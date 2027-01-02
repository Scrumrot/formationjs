import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { ServerKitInput, ServerKitOutput } from "./adapters.js";
import { emitServerKit, emitWebKit } from "./emit-server-kit.js";

// What is asserted here is the text of branches the golden project's
// resources do not reach. That the text *compiles and runs* is the golden
// project's job (examples/golden-api), not this file's.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<
      FieldNode,
      "optional" | "nullable" | "readOnly" | "requiredInOutput" | "defaultValue" | "unique"
    >
  > = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const whole: FieldShape = { kind: "number", integer: true };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
const fraction: FieldShape = { kind: "number", integer: false };
// The two dates a Zod schema holds as a `Date`, exactly as its ingest writes
// them: `time` is false for both (it picks the form control, and a Date draws
// a date picker), and only `coerce` tells `z.coerce.date()` from `z.date()`.
const dateOnly: FieldShape = { kind: "date", time: false, encoding: "date-object" };
const coercedDate: FieldShape = { ...dateOnly, coerce: true };
// What that ingest writes for a field the validator fills in (`.default()`):
// optional to send, and in every value the validator returns.
const filled = { optional: true, requiredInOutput: true } as const;

const resourceOf = (fields: readonly FieldNode[], options: ResourceOptions = {}): Resource => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const emit = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  origin: ServerKitInput["schemaOrigin"] = "generated",
): ServerKitOutput =>
  emitServerKit({
    resource: resourceOf(fields, options),
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: origin,
  });

const fileOf = (output: ServerKitOutput, path: string): string =>
  output.files.find((file) => file.path === path)?.content ?? "";

describe("the half of the kit a browser is sent", () => {
  const web = (
    fields: readonly FieldNode[],
    options: ResourceOptions = {},
    guard?: ServerKitInput["guard"],
  ): ServerKitOutput =>
    emitWebKit({
      resource: resourceOf(fields, options),
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      ...(guard === undefined ? {} : { guard }),
    });
  const fields = [field("total", whole), field("placedAt", instant)];
  /** Each declaration of a module that is a comment and an exported type under it. */
  const declarations = (source: string): readonly string[] =>
    source
      .split("\n\n")
      .map((block) => block.trim())
      .filter((block) => block.includes("export type "));

  it("is the model and a module of types, and nothing that answers a request", () => {
    const output = web(fields);

    expect(output.files.map((file) => file.path)).toEqual(["model.ts", "types.ts"]);
    expect(fileOf(output, "model.ts")).toBe(fileOf(emit(fields), "model.ts"));
    expect(fileOf(output, "types.ts")).not.toMatch(/^(export )?(const|function) /m);
  });

  it("declares each type in the text the repository and the handlers declare it in", () => {
    const kit = emit(fields);
    const server = `${fileOf(kit, "repository.ts")}\n${fileOf(kit, "handlers.ts")}`;
    const declared = declarations(fileOf(web(fields), "types.ts"));

    expect(declared.map((block) => /export type (\w+)/.exec(block)?.[1])).toEqual([
      "OrderFilter",
      "OrderSort",
      "OrderPage",
      "OrderIssue",
      // An issue of a file taken in, at its row, which the client reads.
      "OrderRowIssue",
    ]);
    expect(declared.filter((block) => !server.includes(block))).toEqual([]);
    // Not the query a repository is handed: nothing a browser is sent names it.
    expect(fileOf(web(fields), "types.ts")).not.toContain("OrderListQuery");
  });

  it("names the types module where the whole kit names the repository and the handlers", () => {
    const { binding } = web(fields);

    expect([binding.modelModule, binding.repositoryModule, binding.handlersModule]).toEqual([
      "model",
      "types",
      "types",
    ]);
    expect(binding.publicValues).toEqual({ model: ["orderInputSchema"] });
    expect(binding.publicTypes).toEqual({
      model: ["Order", "OrderInput", "OrderKey"],
      types: ["OrderFilter", "OrderSort", "OrderPage", "OrderIssue", "OrderRowIssue"],
    });
    expect(binding.openapiModule).toBeUndefined();
    expect(binding.exampleModule).toBeUndefined();
  });

  it("declares only what the operations give a client to be typed by", () => {
    const types = (operations: NonNullable<ResourceOptions["operations"]>): string =>
      fileOf(web(fields, { operations }), "types.ts");

    // A list with nothing to narrow it by would still be in an order.
    // An issue, and an issue at a row of a file, which a create takes too.
    expect(declarations(types(["read", "create"]))).toHaveLength(2);
    expect(types(["read", "create"])).toContain("export type OrderIssue");
    expect(types(["read", "create"])).toContain("export type OrderRowIssue");
    expect(types(["read", "update"])).not.toContain("OrderRowIssue");
    // No page, so nothing of the model's to import.
    expect(types(["read", "create"])).not.toContain("import");
    expect(types(["list"])).toContain('import type { Order } from "./model";');
  });

  it("writes no types module for a resource with none of them to declare", () => {
    const output = web(fields, { operations: ["read", "delete"] });

    expect(output.files.map((file) => file.path)).toEqual(["model.ts"]);
    expect(output.binding.publicTypes["types"]).toEqual([]);
  });

  it("settles a guard as the whole kit does, so a client knows of the same refusals", () => {
    const rules = {
      access: {
        list: { kind: "signed-in" },
        read: { kind: "signed-in" },
        create: { kind: "roles", roles: ["clerk"] },
        update: { kind: "roles", roles: ["clerk"] },
        delete: { kind: "roles", roles: ["clerk"] },
      },
      challenge: "Bearer",
    } as const;
    const open = {
      access: {
        list: { kind: "anyone" },
        read: { kind: "anyone" },
        create: { kind: "anyone" },
        update: { kind: "anyone" },
        delete: { kind: "anyone" },
      },
      challenge: "Bearer",
    } as const;
    const entire = (guard: ServerKitInput["guard"]): ServerKitOutput =>
      emitServerKit({
        resource: resourceOf(fields),
        schemaModule: "schema",
        schemaExport: "orderSchema",
        schemaOrigin: "generated",
        ...(guard === undefined ? {} : { guard }),
      });

    expect(web(fields, {}, rules).binding.guard).toEqual(entire(rules).binding.guard);
    expect(web(fields, {}, rules).binding.guard).toBeDefined();
    // Rules that ask nothing of anyone are no guard, here as there.
    expect(web(fields, {}, open).binding.guard).toBeUndefined();
  });

  it("says of the model what the whole kit says of it", () => {
    const authored = [field("total", whole), field("createdAt", instant, { readOnly: true })];
    const input = {
      resource: resourceOf(authored),
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "authored",
    } as const;

    expect(emitWebKit(input).diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "resource/input-derived",
    ]);
  });
});

describe("the model module", () => {
  it("uses the schema itself as the input when the server owns none of it", () => {
    const model = fileOf(emit([field("total", whole)]), "model.ts");

    expect(model).toContain("export const orderInputSchema = orderSchema;");
    // The added key is the one thing a stored record has that the schema lacks.
    expect(model).toContain(
      "export type Order = z.output<typeof orderSchema> & Readonly<{ id: string }>;",
    );
  });

  it("leaves the server's fields out of the input", () => {
    const model = fileOf(
      emit([
        field("id", uuid, { readOnly: true }),
        field("total", whole),
        field("createdAt", instant, { readOnly: true }),
      ]),
      "model.ts",
    );

    expect(model).toContain(
      "export const orderInputSchema = orderSchema.omit({ id: true, createdAt: true });",
    );
  });

  it("types a key the client mints straight off the schema, and a numbered one as a number", () => {
    const minted = fileOf(emit([field("sku", text)], { key: "sku" }), "model.ts");
    const numbered = fileOf(emit([field("id", whole, { readOnly: true })]), "model.ts");

    expect(minted).toContain("export type Order = z.output<typeof orderSchema>;");
    expect(numbered).toContain("Readonly<{ id: number }>");
    expect(numbered).toContain("export type OrderKey = number;");
  });

  it("quotes a key that is not an identifier", () => {
    const output = emit([field("order-id", uuid, { readOnly: true })], { key: "order-id" });

    expect(fileOf(output, "model.ts")).toContain('orderSchema.omit({ "order-id": true })');
    expect(fileOf(output, "repository.ts")).toContain('record["order-id"]');
  });
});

describe("defaults", () => {
  const stock = (extra: Partial<FieldNode>): FieldNode => ({
    ...field("stock", whole, { optional: true }),
    defaultValue: 0,
    ...extra,
  });

  it("applies a document's default to an optional field, in the input validator", () => {
    expect(fileOf(emit([stock({})]), "model.ts")).toContain(
      "export const orderInputSchema = orderSchema.extend({ stock: orderSchema.shape.stock.default(0) });",
    );
  });

  it("does not loosen a required field by defaulting it", () => {
    expect(fileOf(emit([stock({ optional: false })]), "model.ts")).toContain(
      "export const orderInputSchema = orderSchema;",
    );
  });

  it("leaves an authored schema's defaults to the schema, which already applies them", () => {
    expect(fileOf(emit([stock({})], {}, "authored"), "model.ts")).toContain(
      "export const orderInputSchema = orderSchema;",
    );
  });

  it("ignores a default that is not a value of the field's own kind", () => {
    expect(fileOf(emit([stock({ defaultValue: "none" })]), "model.ts")).not.toContain(".default(");
  });

  it("does not apply a default the field's own rules refuse", () => {
    // `.default()` skips validation: applied, the value went into a record
    // and the table, which checks the minimum, refused the row.
    const atLeastFive: FieldShape = { kind: "number", integer: true, min: { value: 5 } };
    const model = fileOf(
      emit([{ ...field("stock", atLeastFive, { optional: true }), defaultValue: 1 }]),
      "model.ts",
    );

    expect(model).toContain("export const orderInputSchema = orderSchema;");
    expect(model).not.toContain("A field left out takes the default");
  });
});

describe("one blank", () => {
  it("stores a field that may be left out or null as left out", () => {
    const repository = fileOf(
      emit([field("note", text, { optional: true, nullable: true }), field("total", whole)]),
      "repository.ts",
    );

    expect(repository).toContain("const { note: blank0, ...rest } = input;");
    expect(repository).toContain(
      "...(blank0 === null || blank0 === undefined ? {} : { note: blank0 }),",
    );
    expect(repository).toContain("...settled(input),");
  });

  it("does not promise a field the schema fills in and a null then blanks", () => {
    // `retries` may be left out or null, and the document states a default.
    // The validator fills it in, so the input always has it. Sent as null it
    // is the record's blank and is dropped, so what `settled` gives back does
    // not always have it, and typed as the input it did not compile. Nothing
    // generated this before a schema was written to be awkward on purpose
    // (examples/golden-rust/schemas/oddity.json).
    const repository = fileOf(
      emit([
        field("retries", whole, { optional: true, nullable: true, defaultValue: 3 }),
        field("note", text, { optional: true, nullable: true }),
        field("total", whole),
      ]),
      "repository.ts",
    );

    expect(repository).toContain(
      'const settled = (input: OrderInput): Omit<OrderInput, "retries"> & Partial<Pick<OrderInput, "retries">> => {',
    );
    // A blank with no default was optional in the input all along.
    expect(repository).not.toMatch(/Pick<OrderInput, [^>]*"note"/);
  });

  it("types what it gives back as the input where no blank has a default", () => {
    const repository = fileOf(
      emit([field("note", text, { optional: true, nullable: true }), field("total", whole)]),
      "repository.ts",
    );

    expect(repository).toContain("const settled = (input: OrderInput): OrderInput => {");
  });

  it("holds a uuid that is not the key in the case a database returns it in", () => {
    // A `uuid` column hands back lower case. Held as it arrived, a record
    // created with capitals read back one way from memory and another from a
    // table (examples/golden-api pins it on both).
    const repository = fileOf(
      emit([
        field("pairedWith", uuid, { optional: true }),
        field("owner", uuid),
        field("others", { kind: "array", of: uuid }),
        field("total", whole),
      ]),
      "repository.ts",
    );

    expect(repository).toContain("const lowered = <T>(value: T): T =>");
    expect(repository).toContain("owner: lowered(input.owner),");
    expect(repository).toContain("others: lowered(input.others),");
    expect(repository).toContain(
      "...(input.pairedWith === undefined ? {} : { pairedWith: lowered(input.pairedWith) }),",
    );
  });

  it("leaves the key to the repository, which settles it where it mints or finds it", () => {
    const repository = fileOf(emit([field("id", uuid), field("total", whole)]), "repository.ts");

    // A key the client mints is lowered where the record is stored under it.
    expect(repository).not.toContain("lowered");
    expect(repository).toContain("const key = input.id.toLowerCase();");
  });

  it("emits nothing for it when no field has two blanks", () => {
    const repository = fileOf(
      emit([field("note", text, { optional: true }), field("closed", text, { nullable: true })]),
      "repository.ts",
    );

    expect(repository).not.toContain("settled");
    expect(repository).toContain("...input,");
  });

  it("stores an optional field with no type as left out when it is sent as null", () => {
    // Validated as anything, so null arrives although the IR never calls the
    // field nullable. Kept as null here, it was left out by a database.
    const anything: FieldShape = { kind: "unsupported", reason: "the schema sets no type" };
    const repository = fileOf(
      emit([field("metadata", anything, { optional: true }), field("total", whole)]),
      "repository.ts",
    );

    expect(repository).toContain("const { metadata: blank0, ...rest } = input;");
    expect(repository).toContain(
      "...(blank0 === null || blank0 === undefined ? {} : { metadata: blank0 }),",
    );
  });

  it("keeps null in a field with no type that every record has, where null is a value", () => {
    const anything: FieldShape = { kind: "unsupported", reason: "the schema sets no type" };
    const repository = fileOf(
      emit([field("payload", anything), field("total", whole)]),
      "repository.ts",
    );

    expect(repository).not.toContain("settled");
    expect(repository).toContain("...input,");
  });

  it("is null, not left out, for a field the validator always fills", () => {
    // `.nullable().default(null)`: a client may leave it out or send null, and
    // the record's type requires it either way. Settling it to "left out"
    // would not compile, and would drop a field the API says is always there.
    const repository = fileOf(
      emit(
        [field("room", text, { ...filled, nullable: true, defaultValue: null })],
        {},
        "authored",
      ),
      "repository.ts",
    );

    expect(repository).not.toContain("settled");
    expect(repository).toContain("...input,");
  });
});

describe("what the model warns about", () => {
  const managed = [field("id", uuid, { readOnly: true }), field("total", whole)];

  it("says an authored schema's input was derived with omit, which refinements forbid", () => {
    expect(emit(managed, {}, "authored").diagnostics.map((entry) => entry.code)).toEqual([
      "resource/input-derived",
    ]);
  });

  it("says nothing for a generated schema, which has no refinements to trip on", () => {
    expect(emit(managed, {}, "generated").diagnostics).toEqual([]);
  });

  it("names the values a JSON body cannot carry", () => {
    const output = emit([
      field("due", dateOnly),
      field("scan", { kind: "file", multiple: false }),
      // Server-owned, so never read from a body: not a transport problem.
      field("createdAt", dateOnly, { readOnly: true }),
    ]);

    expect(output.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/not-json", ["due"]],
      ["resource/not-json", ["scan"]],
      // And so no record of it can be written by anything generated: the
      // first field no body can carry is the one that stops an example.
      ["resource/example-missing", ["due"]],
    ]);
  });

  it("says nothing about a date that converts the text a body carries", () => {
    // z.coerce.date() answers 201 to ISO text. A warning that every request
    // will fail would be false, and its advice was to use z.coerce.date().
    const output = emit([
      field("startsAt", coercedDate),
      field("endsAt", coercedDate, { optional: true }),
      field("holidays", { kind: "array", of: coercedDate }),
    ]);

    expect(output.diagnostics).toEqual([]);
  });

  it("says what a request really meets: refused outright only where no body has a way through", () => {
    const messages = Object.fromEntries(
      emit([
        field("due", dateOnly),
        field("remindAt", dateOnly, { optional: true }),
        field("closedAt", dateOnly, { nullable: true }),
        field("holidays", { kind: "array", of: dateOnly }),
        {
          ...field("window", {
            kind: "object",
            fields: [{ ...field("from", dateOnly), path: ["window", "from"] }],
          }),
          optional: true,
        },
      ])
        .diagnostics.filter((entry) => entry.code === "resource/not-json")
        .map((entry) => [(entry.path ?? []).join("."), entry.message]),
    );

    expect(Object.keys(messages)).toEqual([
      "due",
      "remindAt",
      "closedAt",
      "holidays",
      "window.from",
    ]);
    // Required, and the Date itself: a body can neither send it nor leave it out.
    expect(messages["due"]).toContain("every create and every replace is rejected (422)");
    // Each of the others has a body that passes: left out, null, an empty list,
    // no `window` at all. Only a request that sends a date there is refused.
    expect(
      ["remindAt", "closedAt", "holidays", "window.from"].map((path) => messages[path]),
    ).toEqual(
      Array.from({ length: 4 }, () =>
        expect.stringContaining("A request that sends a date there is rejected (422)."),
      ),
    );
    expect(Object.values(messages).some((message) => message.includes("every request"))).toBe(
      false,
    );
    // The advice is something that silences the warning (see the case above).
    expect(messages["remindAt"]).toContain("use z.coerce.date()");
  });

  it("speaks only of the requests the resource takes, and of none when it takes none", () => {
    const fields = [field("due", dateOnly), field("scan", { kind: "file", multiple: false })];
    const messageFor = (operations: NonNullable<ResourceOptions["operations"]>): string =>
      emit(fields, { operations }).diagnostics[0]?.message ?? "";

    expect(messageFor(["list", "create"])).toContain("so every create is rejected (422)");
    expect(messageFor(["read", "update"])).toContain("so every replace is rejected (422)");
    // Listed, read and deleted: no request carries a body, so nothing a body
    // cannot carry is a problem.
    expect(emit(fields, { operations: ["list", "read", "delete"] }).diagnostics).toEqual([]);
  });
});

describe("the repository module", () => {
  it("declares only what the chosen operations need", () => {
    const output = emit([field("total", whole)], { operations: ["list", "read"] });
    const repository = fileOf(output, "repository.ts");

    expect(repository).toContain('import type { Order, OrderKey } from "./model";');
    expect(repository).not.toContain("OrderCreateResult");
    expect(repository).not.toContain("create:");
    expect(repository).not.toContain("remove:");
    expect(output.binding.publicTypes["repository"]).toEqual([
      "OrderFilter",
      "OrderSort",
      "OrderPlace",
      "OrderListQuery",
      "OrderPage",
      "OrderRepository",
    ]);
  });

  it("numbers an integer key by counting, so no number is handed out twice", () => {
    // This case used to pin `id: Math.max(0, ...records.keys()) + 1`, "from
    // what is stored". Delete the newest record and that hands its number out
    // again, which a database's identity column never does; and the spread is
    // a RangeError once a couple of hundred thousand records are held.
    const repository = fileOf(emit([field("id", whole, { readOnly: true })]), "repository.ts");

    expect(repository).not.toContain("...records.keys()");
    expect(repository).toContain(
      "last: (options.seed ?? []).reduce((highest, record) => Math.max(highest, record.id), 0),",
    );
    expect(repository).toContain("numbered.last += 1;");
    expect(repository).toContain("id: numbered.last,");
  });

  it("keeps no counter where it mints no number", () => {
    const uuidKey = fileOf(emit([field("total", whole)]), "repository.ts");
    const clientNumber = fileOf(emit([field("seat", whole)], { key: "seat" }), "repository.ts");
    const neverCreated = fileOf(
      emit([field("id", whole, { readOnly: true })], { operations: ["list", "read"] }),
      "repository.ts",
    );

    expect(uuidKey).not.toContain("numbered");
    expect(clientNumber).not.toContain("numbered");
    // Declared and never moved on would not compile under `noUnusedLocals`.
    expect(neverCreated).not.toContain("numbered");
  });

  it("holds a uuid key in lower case: a client's, a seed's, and so one key in any case", () => {
    const repository = fileOf(emit([field("id", uuid), field("total", whole)]), "repository.ts");

    // Sent again in another case it is the same key, as a uuid column has it.
    expect(repository).toContain("const key = input.id.toLowerCase();");
    expect(repository).toContain('if (records.has(key)) return { kind: "conflict" };');
    // And the record is made with it so, where a record is made: for a create
    // and for every row of a file alike.
    expect(repository).toContain("id: input.id.toLowerCase(),");
    expect(repository).toContain("records.set(record.id, record);");
    expect(repository).toContain(".map((record) => ({ ...record, id: record.id.toLowerCase() }))");
  });

  it("leaves a text key as it was sent, since text has a case", () => {
    const repository = fileOf(emit([field("sku", text)], { key: "sku" }), "repository.ts");

    expect(repository).not.toContain("toLowerCase");
    expect(repository).toContain('if (records.has(input.sku)) return { kind: "conflict" };');
  });

  describe("narrows a list as a database does", () => {
    const narrowed = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
      fileOf(emit(fields, options), "repository.ts");

    it("declares the filter beside the query that carries it, each field as its own kind", () => {
      const source = narrowed([
        field("status", text),
        field("gift", { kind: "boolean" }, { optional: true }),
        field("quantity", whole),
        field("order-ref", text),
      ]);

      // The filters first, then the two ends of the one field here that has
      // a range, then what each field of text contains.
      expect(source).toContain(
        'export type OrderFilter = Readonly<{ status?: string; gift?: boolean; quantity?: number; "order-ref"?: string; "quantity.from"?: number; "quantity.to"?: number; "status.contains"?: string; "order-ref.contains"?: string; }>;',
      );
      expect(source).toContain(
        "export type OrderListQuery = Readonly<{ limit: number; offset: number; after?: OrderPlace; filter?: OrderFilter; sort?: OrderSort }>;",
      );
    });

    it("holds a value by exact equality, before it sorts and slices", () => {
      const source = narrowed([field("status", text), field("order-ref", text)]);

      expect(source).toContain(
        '(filter.status === undefined || record.status === filter.status) && (filter["order-ref"] === undefined || record["order-ref"] === filter["order-ref"]) && ',
      );
      // Left out, the filter narrows nothing: a caller that pages need not name it.
      expect(source).toContain("list: async ({ limit, offset, after, filter = {}, sort }) => {");
    });

    it("declares none of it where no field narrows the list, or nothing is listed", () => {
      const unnarrowed = narrowed([field("lines", { kind: "array", of: text })]);
      const unlisted = narrowed([field("status", text), field("price", fraction)], {
        operations: ["read", "create"],
      });

      expect(unnarrowed).toContain(
        "export type OrderListQuery = Readonly<{ limit: number; offset: number; after?: OrderPlace; sort?: OrderSort }>;",
      );
      expect(unnarrowed).toContain(
        [
          "const order = sort === undefined ? inOrder : sortedBy(sort);",
          "const all = [...records.values()].sort(order);",
        ].join("\n"),
      );
      expect(unnarrowed).not.toContain("OrderFilter");
      expect(unnarrowed).not.toContain("const holds");
      expect(unnarrowed).not.toContain("const within");
      expect(unlisted).not.toContain("OrderFilter");
      expect(unlisted).not.toContain("const holds");
      expect(unlisted).not.toContain("const within");
    });
  });

  describe("narrows a list to the text a field contains, as a database does", () => {
    const narrowed = (fields: readonly FieldNode[]): string =>
      fileOf(emit(fields), "repository.ts");

    it("folds A to Z and nothing else, and finds a blank in nothing", () => {
      const source = narrowed([field("title", text, { optional: true })]);

      expect(source).toContain(
        [
          "const folded = (text: string): string =>",
          '  text.replace(/[A-Z]/g, (letter) => "abcdefghijklmnopqrstuvwxyz"["ABCDEFGHIJKLMNOPQRSTUVWXYZ".indexOf(letter)] ?? letter);',
        ].join("\n"),
      );
      expect(source).toContain(
        [
          "const contains = (held: string | null | undefined, asked: string | undefined): boolean =>",
          "  asked === undefined ||",
          "  (held !== null && held !== undefined && folded(held).includes(folded(asked)));",
        ].join("\n"),
      );
      expect(source).toContain('contains(record.title, filter["title.contains"]);');
      // Not a string's own lower-casing, which folds far more than A to Z.
      expect(source).not.toContain("letter.toLowerCase");
    });

    it("writes none of it where no field is text somebody types", () => {
      const source = narrowed([field("id", { kind: "string", format: "uuid" }), field("n", whole)]);

      expect(source).not.toContain(".contains");
      expect(source).not.toContain("const folded");
    });
  });

  describe("narrows a list to a range as a database does", () => {
    const narrowed = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
      fileOf(emit(fields, options), "repository.ts");

    it("declares the two ends of each range in the filter, under the parameters' own names", () => {
      const source = narrowed([
        field("status", text),
        field("quantity", whole),
        field("price", fraction),
        field("dueOn", day),
        field("placedAt", instant),
      ]);

      // After the filters, the least before the most. A day and a point in
      // time are the text a query carries.
      expect(source).toContain(
        'export type OrderFilter = Readonly<{ status?: string; quantity?: number; "quantity.from"?: number; "quantity.to"?: number; "price.from"?: number; "price.to"?: number; "dueOn.from"?: string; "dueOn.to"?: string; "placedAt.from"?: string; "placedAt.to"?: string; "status.contains"?: string; }>;',
      );
      expect(source).toContain(
        "export type OrderListQuery = Readonly<{ limit: number; offset: number; after?: OrderPlace; filter?: OrderFilter; sort?: OrderSort }>;",
      );
    });

    it("holds a record to both ends, each kind of value compared its own way", () => {
      const source = narrowed([
        field("status", text),
        field("quantity", whole),
        field("price", fraction),
        field("dueOn", day),
        field("placedAt", instant),
      ]);

      expect(source).toContain(
        [
          "(filter.status === undefined || record.status === filter.status)",
          "(filter.quantity === undefined || record.quantity === filter.quantity)",
          'within(record.quantity, filter["quantity.from"], filter["quantity.to"])',
          'within(record.price, filter["price.from"], filter["price.to"])',
          // A day by its ISO text, which is in the calendar's order.
          'within(record.dueOn, filter["dueOn.from"], filter["dueOn.to"])',
          // A point in time by the millisecond it is at, both sides.
          'within(momentOf(record.placedAt), momentOf(filter["placedAt.from"]), momentOf(filter["placedAt.to"]))',
          'contains(record.status, filter["status.contains"]);',
        ].join(" && "),
      );
    });

    it("leaves a blank out of every range, lets a least above its most be empty, and counts what is left", () => {
      const source = narrowed([field("price", fraction, { optional: true, nullable: true })]);

      expect(source).toContain(
        [
          "const within = (",
          "  held: number | null | undefined,",
          "  from: number | undefined,",
          "  to: number | undefined,",
          "): boolean =>",
          // No end given: every record, a blank one among them.
          "  (from === undefined && to === undefined) ||",
          // An end given: a blank is in no range. Both ends are in it, and a
          // least above its most is two tests no value passes, not an error.
          "  (held !== null &&",
          "    held !== undefined &&",
          "    (from === undefined || held >= from) &&",
          "    (to === undefined || held <= to));",
        ].join("\n"),
      );
      // Narrowed first: the total is of what the ranges left, and the page is
      // cut from that, or from what of it follows a place.
      expect(source).toContain(
        [
          "const order = sort === undefined ? inOrder : sortedBy(sort);",
          "const all = [...records.values()].filter(holds(filter)).sort(order);",
        ].join("\n"),
      );
      expect(source).toContain(
        "return { items: rest.slice(offset, offset + limit), total: all.length };",
      );
    });

    it("types what is compared for the kinds of range a resource has, and no others", () => {
      const days = narrowed([field("dueOn", day)]);
      const both = narrowed([field("dueOn", day), field("price", fraction)]);
      const moments = narrowed([field("placedAt", instant)]);

      expect(days).toContain("  held: string | null | undefined,");
      expect(both).toContain("  held: number | string | null | undefined,");
      // A point in time is compared as a number, whatever a record holds it as.
      expect(moments).toContain("  held: number | null | undefined,");
    });

    it("reads a point in time for a range of a field no list is sorted by", () => {
      // `-at` gives way to `at` as something to sort by, and still has a range.
      const source = narrowed([field("-at", instant), field("at", text)]);

      expect(source).not.toContain('"-at": (record) =>');
      expect(source).toContain("const momentOf = ");
      expect(source).toContain(
        'within(momentOf(record["-at"]), momentOf(filter["-at.from"]), momentOf(filter["-at.to"]))',
      );
    });

    it("is declared for a list only a range narrows", () => {
      const source = narrowed([field("price", fraction)]);

      expect(source).toContain(
        'export type OrderFilter = Readonly<{ "price.from"?: number; "price.to"?: number; }>;',
      );
      expect(source).toContain("list: async ({ limit, offset, after, filter = {}, sort }) => {");
      // And is among what the folder's index re-exports.
      expect(emit([field("price", fraction)]).binding.publicTypes["repository"]).toContain(
        "OrderFilter",
      );
    });
  });

  describe("reads a list on from a place", () => {
    const placed = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
      fileOf(emit(fields, options), "repository.ts");

    it("declares a place as the key and whatever an order reads, each as the record has it", () => {
      const source = placed([
        field("status", text),
        field("lines", { kind: "array", of: text }),
        field("createdAt", instant, { readOnly: true }),
      ]);

      // The stamp the list's own order reads first, then each field a list is
      // sorted by. Not a list: nothing is in order of one.
      expect(source).toContain(
        'export type OrderPlace = Readonly<Pick<Order, "id"> & Partial<Pick<Order, "createdAt" | "status">>>;',
      );
      expect(source).toContain(
        "export type OrderPage = Readonly<{ items: readonly Order[]; total: number; next?: string }>;",
      );
    });

    it("says when a page has a `next`, by which orders of the list have a cursor", () => {
      const short: FieldShape = { kind: "string", max: { value: 80 } };
      const always = " * exactly when a record follows this page in the order the list is in. They";

      // Every order has a cursor: a `next` exactly when a record follows.
      expect(placed([field("status", short)])).toContain(always);
      // Not under a sort by long text, where a page says none whatever
      // follows it. The comment once promised one there too, and a caller
      // who walked `next` by it stopped after the first page.
      const some = placed([field("status", short), field("notes", text)]);

      expect(some).toContain(
        [
          " * exactly when a record follows this page in an order that has a cursor, and",
          " * never under a `sort` by a field of long text, which has none: there a page",
          " * says nothing of what follows it, and `total` says how far the list goes.",
        ].join("\n"),
      );
      expect(some).not.toContain(always);
      expect(some).toContain(
        "export type OrderPage = Readonly<{ items: readonly Order[]; total: number; next?: string }>;",
      );
    });

    it("declares an adopted API's page as its client builds it, whatever its key is", () => {
      // An API somebody else wrote. Which lists have a cursor is formation's
      // rule about its own cursors, and that API does not use them: its page
      // once had a `next` or not by the length of its key, and said so by a
      // rule that is not that API's. One page type, and nothing of a cursor.
      const adopted = (id: FieldShape): string =>
        fileOf(
          emitWebKit({
            resource: resourceOf([field("id", id), field("notes", text)], {
              key: "id",
              heldElsewhere: true,
            }),
            schemaModule: "schema",
            schemaExport: "orderSchema",
            schemaOrigin: "generated",
            adopted: true,
          }),
          "types.ts",
        );
      const page = (source: string): string =>
        source.slice(
          source.indexOf("/**\n * A page of the list"),
          source.indexOf("OrderPage = ") + 80,
        );

      expect(page(adopted(text))).toBe(page(adopted(uuid)));
      expect(adopted(text)).toContain(
        [
          "/**",
          " * A page of the list, as the client beside this builds one. That client reads",
          " * the list on by `offset`.",
          " */",
          "export type OrderPage = Readonly<{ items: readonly Order[]; total: number }>;",
        ].join("\n"),
      );
      [adopted(text), adopted(uuid)].forEach((source) => {
        expect(source).not.toContain("cursor");
        expect(source).not.toContain("next");
      });
    });

    it("declares a page with no `next` where the key is text with no small maximum", () => {
      // No order of such a list has a cursor, so no page of it says where the
      // next starts: a client is typed by this declaration.
      const source = placed([field("slug", text), field("status", text)], { key: "slug" });

      expect(source).toContain(
        "export type OrderPage = Readonly<{ items: readonly Order[]; total: number }>;",
      );
      expect(source).toContain(
        " * There is no `next`: this list has no cursor, since a cursor holds the key",
      );
      // The repository still reads on from a place, for code that calls it
      // itself, and says the routes never do.
      expect(source).toContain('export type OrderPlace = Readonly<Pick<Order, "slug">');
      expect(source).toContain(
        " * `limit` is how many records to return. Formation's own routes never ask",
      );
      // The types module a client beside routes in another language is typed
      // by declares the same page.
      expect(
        fileOf(
          emitWebKit({
            resource: resourceOf([field("slug", text)], { key: "slug" }),
            schemaModule: "schema",
            schemaExport: "orderSchema",
            schemaOrigin: "generated",
          }),
          "types.ts",
        ),
      ).toContain("export type OrderPage = Readonly<{ items: readonly Order[]; total: number }>;");
    });

    it("is the key alone where nothing but the key puts a list in order", () => {
      expect(placed([field("lines", { kind: "array", of: text })])).toContain(
        'export type OrderPlace = Readonly<Pick<Order, "id">>;',
      );
    });

    it("finds what follows a place by the comparison the list is sorted by", () => {
      const source = placed([field("status", text)]);

      // One comparison for both: a second spelling of the order is one that
      // can come to disagree with the first, and then a page starts where the
      // list does not say it does.
      // The place's key in lower case first, where it is a uuid: a record's is
      // held so, a caller's place is as it was written, and a database
      // compares the number either spells.
      expect(source).toContain(
        [
          "const from = after === undefined ? undefined : { ...after, id: after.id.toLowerCase() };",
          "const rest = from === undefined ? all : all.filter((record) => order(from, record) < 0);",
        ].join("\n"),
      );
      // A key that is text or a number is itself as it came.
      expect(placed([field("sku", text), field("status", text)], { key: "sku" })).toContain(
        "const rest = after === undefined ? all : all.filter((record) => order(after, record) < 0);",
      );
      // The total is of every record the filter leaves, wherever the page starts.
      expect(source).toContain(
        "return { items: rest.slice(offset, offset + limit), total: all.length };",
      );
      expect(source).toContain("(left: OrderPlace, right: OrderPlace): number => {");
    });

    it("narrows by a uuid as the number it is, in either case", () => {
      expect(placed([field("thread", uuid, { optional: true })])).toContain(
        "(filter.thread === undefined || record.thread?.toLowerCase() === filter.thread.toLowerCase())",
      );
    });
  });

  describe("lists in the order a database is asked for", () => {
    const list = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
      fileOf(emit(fields, options), "repository.ts");

    it("sorts by key, each kind of key in its own order", () => {
      const byUuid = list([field("total", whole)]);
      const byNumber = list([field("id", whole, { readOnly: true })]);
      const byText = list([field("sku", text)], { key: "sku" });

      // Insertion order, which is what a `Map` has, is neither of the orders
      // a database is asked for.
      expect(byUuid).toContain(
        [
          "const order = sort === undefined ? inOrder : sortedBy(sort);",
          "const all = [...records.values()].filter(holds(filter)).sort(order);",
        ].join("\n"),
      );
      expect(byUuid).toContain("(left.id < right.id ? -1 : left.id > right.id ? 1 : 0);");
      expect(byNumber).toContain("  left.id - right.id;");
      expect(byText).toContain("  byCodePoint(left.sku, right.sku);");
      // Declared where there is text to put in order, and a uuid a list can be
      // sorted by is text. Where everything is a number it would be a function
      // nothing calls.
      expect(byNumber).not.toContain("byCodePoint");
    });

    it("puts the oldest first where a record says when it was created, then by key", () => {
      const source = list([
        field("total", whole),
        field("createdAt", instant, { readOnly: true }),
        field("updatedAt", instant, { readOnly: true }),
      ]);

      expect(source).toContain(
        "  stampedAt(left.createdAt) - stampedAt(right.createdAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);",
      );
      // Only creation orders a list: the query does not sort by the other stamp.
      expect(source).not.toContain("stampedAt(left.updatedAt)");
    });

    it("declares nothing to sort by where nothing is listed", () => {
      const source = list([field("sku", text), field("createdAt", instant, { readOnly: true })], {
        key: "sku",
        operations: ["read", "create"],
      });

      expect(source).not.toContain("inOrder");
      expect(source).not.toContain("byCodePoint");
      expect(source).not.toContain("stampedAt");
    });
  });

  describe("puts a list in the order that was asked for", () => {
    const sorted = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
      fileOf(emit(fields, options), "repository.ts");

    it("declares what a list can be sorted by, the key and the server's own fields included", () => {
      const source = sorted([
        field("status", text),
        field("lines", { kind: "array", of: text }),
        field("order-ref", text),
        field("createdAt", instant, { readOnly: true }),
      ]);

      // The list has no order, so it is not something to sort by.
      expect(source).toContain(
        'export type OrderSort = Readonly<{ by: "id" | "status" | "order-ref" | "createdAt"; descending?: boolean }>;',
      );
    });

    it("reads each kind of field as what two records are compared by", () => {
      const source = sorted([
        field("status", text),
        field("order-ref", text),
        field("customer", uuid),
        field("total", whole),
        field("gift", { kind: "boolean" }),
        field("createdAt", instant, { readOnly: true }),
      ]);

      // In lower case, where the order of the text is the order of the number.
      expect(source).toContain("id: (record) => record.id.toLowerCase(),");
      // Read off a place, which holds the field only where its order reads
      // it: so a field every record has is read as one that may not be there.
      expect(source).toContain("customer: (record) => record.customer?.toLowerCase(),");
      expect(source).toContain("status: (record) => record.status,");
      expect(source).toContain('"order-ref": (record) => record["order-ref"],');
      expect(source).toContain("total: (record) => record.total,");
      expect(source).toContain(
        'gift: (record) => typeof record.gift === "boolean" ? Number(record.gift) : undefined,',
      );
      // A point in time is a number: its text has no order past year 9999,
      // and a `Date` has no text.
      expect(source).toContain("createdAt: (record) => momentOf(record.createdAt),");
      expect(source).toContain("const momentOf = (");
    });

    it("reads a field a record may leave out as nothing, whichever blank it holds", () => {
      const source = sorted([
        field("note", text, { optional: true, nullable: true }),
        field("customer", uuid, { optional: true }),
        field("gift", { kind: "boolean" }, { nullable: true }),
        // Optional to send and always there to read.
        field("region", text, filled),
      ]);

      expect(source).toContain("note: (record) => record.note ?? undefined,");
      expect(source).toContain("customer: (record) => record.customer?.toLowerCase(),");
      expect(source).toContain(
        'gift: (record) => typeof record.gift === "boolean" ? Number(record.gift) : undefined,',
      );
      expect(source).toContain("region: (record) => record.region,");
    });

    it("puts a blank last both ways, and breaks a tie by key, smallest first both ways", () => {
      const source = sorted([field("status", text)]);

      expect(source).toContain(
        [
          "(a === undefined || b === undefined",
          "  ? Number(a === undefined) - Number(b === undefined)",
          "  : descending",
          "    ? compared(b, a)",
          "    : compared(a, b)) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)",
        ].join("\n"),
      );
    });

    it("compares only what there is to compare", () => {
      const numbers = sorted([field("id", whole, { readOnly: true }), field("total", whole)]);
      const texts = sorted([field("sku", text)], { key: "sku" });
      const both = sorted([field("sku", text), field("total", whole)], { key: "sku" });

      expect(numbers).toContain(
        "const compared = (left: number, right: number): number =>\nleft - right;",
      );
      expect(numbers).toContain("(record: OrderPlace) => number | undefined>> = {");
      expect(numbers).not.toContain("byCodePoint");
      expect(numbers).not.toContain("momentOf");
      expect(texts).toContain(
        "const compared = (left: string, right: string): number =>\nbyCodePoint(left, right);",
      );
      expect(both).toContain(
        "const compared = (left: string | number, right: string | number): number =>",
      );
      expect(both).toContain('typeof left === "string" && typeof right === "string"');
    });

    it("declares none of it where nothing is listed", () => {
      const source = sorted([field("status", text)], { operations: ["read", "create"] });

      expect(source).not.toContain("OrderSort");
      expect(source).not.toContain("SORT_KEYS");
      expect(source).not.toContain("sortedBy");
      expect(source).not.toContain("compared");
    });
  });

  describe("holds a date-time in the spelling a database reads back", () => {
    it("respells the client's date-times, required, optional and blank alike", () => {
      const repository = fileOf(
        emit([
          field("placedAt", instant),
          field("shippedAt", instant, { optional: true }),
          field("closedAt", instant, { nullable: true }),
          field("due-at", instant, { optional: true, nullable: true }),
        ]),
        "repository.ts",
      );

      expect(repository).toContain('const { "due-at": blank0, ...rest } = input;');
      expect(repository).toContain("placedAt: instant(rest.placedAt),");
      // A record may lack it, and may not hold `undefined` in its place.
      expect(repository).toContain(
        "...(rest.shippedAt === undefined ? {} : { shippedAt: instant(rest.shippedAt) }),",
      );
      // Null passes through `instant` untouched.
      expect(repository).toContain("closedAt: instant(rest.closedAt),");
      expect(repository).toContain(
        '...(blank0 === null || blank0 === undefined ? {} : { "due-at": instant(blank0) }),',
      );
      expect(repository).toContain("...settled(input),");
    });

    it("needs no respelling for a day, a Date, or a stamp it writes itself", () => {
      const repository = fileOf(
        emit([
          field("due", { kind: "date", time: false, encoding: "iso-string" }),
          field("startsAt", coercedDate),
          field("createdAt", instant, { readOnly: true }),
        ]),
        "repository.ts",
      );

      expect(repository).not.toContain("instant(");
      expect(repository).not.toContain("asStored");
      expect(repository).not.toContain("settled");
    });

    it("declares none of it where nothing is written", () => {
      const repository = fileOf(
        emit([field("placedAt", instant)], { operations: ["list", "read", "delete"] }),
        "repository.ts",
      );

      expect(repository).not.toContain("asStored");
      expect(repository).not.toContain("settled");
    });
  });

  it("stamps a timestamp in the form the field stores", () => {
    const repository = fileOf(
      emit([
        field(
          "createdOn",
          { kind: "date", time: false, encoding: "iso-string" },
          { readOnly: true },
        ),
        field(
          "updatedAt",
          { kind: "date", time: true, encoding: "date-object" },
          { readOnly: true },
        ),
      ]),
      "repository.ts",
    );

    expect(repository).toContain("createdOn: now.toISOString().slice(0, 10),");
    expect(repository).toContain("updatedAt: now,");
  });

  it("carries an optional server field across a replace only when it is present", () => {
    const repository = fileOf(
      emit([field("reviewer", text, { readOnly: true, optional: true }), field("total", whole)]),
      "repository.ts",
    );

    expect(repository).toContain(
      "...(existing.reviewer === undefined ? {} : { reviewer: existing.reviewer }),",
    );
    // Optional, so nothing has to supply it: no `managed` function is asked for.
    expect(repository).not.toContain("managed:");
    expect(repository).toContain("= {},");
  });

  it("asks its caller for a required field nothing else can fill", () => {
    const output = emit([field("status", text, { readOnly: true }), field("total", whole)]);
    const repository = fileOf(output, "repository.ts");

    expect(repository).toContain('export type OrderManaged = Pick<Order, "status">;');
    expect(repository).toContain("managed: (input: OrderInput) => OrderManaged;");
    expect(repository).toContain("...options.managed(input),");
    expect(output.binding.publicTypes["repository"]).toContain("OrderManaged");
  });

  it("fills a server-owned field from the default its schema states, as the table does", () => {
    // A document's `readOnly` field with a `default`, not required: the column
    // has the default, so a database fills it, and so must this repository.
    const repository = fileOf(
      emit([
        field("state", text, { optional: true, readOnly: true, defaultValue: "open" }),
        field("score", whole, { optional: true, readOnly: true, defaultValue: 7 }),
        field("total", whole),
      ]),
      "repository.ts",
    );

    expect(repository).toContain('state: "open",');
    expect(repository).toContain("score: 7,");
    // The schema gave the values, so the app is not asked for them.
    expect(repository).not.toContain("managed:");
    // Optional in the record's type, so carried across a replace only if there.
    expect(repository).toContain(
      "...(existing.state === undefined ? {} : { state: existing.state }),",
    );
  });

  it("fills an authored schema's read-only default, which its record type requires", () => {
    const status: FieldShape = {
      kind: "enum",
      options: [
        { value: "open", label: "Open" },
        { value: "closed", label: "Closed" },
      ],
    };
    const output = emit(
      [
        field("status", status, { ...filled, readOnly: true, defaultValue: "open" }),
        field("title", text),
      ],
      {},
      "authored",
    );
    const repository = fileOf(output, "repository.ts");

    // Left out, the record literal is missing a property its type requires.
    expect(repository).toContain('status: "open",');
    // And carried whole on a replace: a conditional spread would make it
    // optional in a type that requires it.
    expect(repository).toContain("status: existing.status,");
    expect(repository).not.toContain("existing.status === undefined");
    expect(repository).not.toContain("managed:");
    expect(output.diagnostics.map((entry) => entry.code)).toEqual(["resource/input-derived"]);
  });

  it("fills a server-owned field with null when that is its default and its blank", () => {
    // `.nullable().default(null).readonly()`. The table states this default by
    // saying nothing (a nullable column is null until written), and reads the
    // null back; this repository builds the record itself, so it writes it.
    const repository = fileOf(
      emit(
        [
          field("closedBy", text, {
            ...filled,
            readOnly: true,
            nullable: true,
            defaultValue: null,
          }),
          field("title", text),
        ],
        {},
        "authored",
      ),
      "repository.ts",
    );

    expect(repository).toContain("closedBy: null,");
    expect(repository).toContain("closedBy: existing.closedBy,");
    expect(repository).not.toContain("managed:");
  });

  it("asks its caller for a field every record has when no default it can write fills it", () => {
    // `.default([]).readonly()`: the validator would fill it, but it is left
    // out of the input, and a list is not a default a table column states.
    const repository = fileOf(
      emit(
        [
          field(
            "tags",
            { kind: "array", of: text },
            { ...filled, readOnly: true, defaultValue: [] },
          ),
          field("title", text),
        ],
        {},
        "authored",
      ),
      "repository.ts",
    );

    expect(repository).toContain('export type OrderManaged = Pick<Order, "tags">;');
    expect(repository).toContain("...options.managed(input),");
    expect(repository).toContain("tags: existing.tags,");
  });

  it("does not ask for one when nothing can be created", () => {
    const repository = fileOf(
      emit([field("status", text, { readOnly: true })], { operations: ["list", "read", "update"] }),
      "repository.ts",
    );

    expect(repository).not.toContain("OrderManaged");
    expect(repository).toContain("status: existing.status,");
  });
});

describe("the example module", () => {
  const product = [
    field("sku", { kind: "string", pattern: { value: "^[A-Z]{3}$" } }),
    field("name", text),
    field("createdAt", instant, { readOnly: true }),
  ];

  it("holds two bodies, typed as what the input validator is given", () => {
    const output = emit(product, { key: "sku" });
    const example = fileOf(output, "example.ts");

    expect(example).toContain('import type { orderInputSchema } from "./model";');
    expect(example).toContain("export const orderExample: Readonly<{");
    // The input side: a field the validator fills in may be left out of an
    // example, which the output side would call missing.
    expect(example).toContain("create: z.input<typeof orderInputSchema>;");
    expect(example).toContain("replace: z.input<typeof orderInputSchema>;");
    expect(example).toContain(
      JSON.stringify(
        {
          create: { sku: "ABC", name: "first name" },
          replace: { sku: "ABC", name: "second name" },
        },
        null,
        2,
      ),
    );
    expect(output.binding.exampleModule).toBe("example");
    expect(output.binding.publicValues["example"]).toEqual(["orderExample", "orderRefused"]);
  });

  it("declares no type of its own: a name a module declares is a name no resource can have", () => {
    expect(fileOf(emit(product), "example.ts")).not.toMatch(/^(export )?type /m);
  });

  it("is not written when no example could be made, and the binding does not promise one", () => {
    const output = emit([field("reading", { kind: "unsupported", reason: "no type" })]);

    expect(output.files.map((file) => file.path)).toEqual([
      "model.ts",
      "repository.ts",
      "handlers.ts",
    ]);
    expect(output.binding.exampleModule).toBeUndefined();
    expect(output.binding.publicValues["example"]).toBeUndefined();
    expect(output.diagnostics.map((entry) => entry.code)).toEqual(["resource/example-missing"]);
  });

  it("is not written for a resource nothing can create, and nothing is said", () => {
    const output = emit(product, { operations: ["list", "read"] });

    expect(output.files.map((file) => file.path)).not.toContain("example.ts");
    expect(output.diagnostics).toEqual([]);
  });

  it("passes on what the examples the schema states were not used for", () => {
    const output = emit([{ ...field("name", text), examples: [7] }]);

    expect(output.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
      ["resource/example-ignored", ["name"]],
    ]);
    expect(fileOf(output, "example.ts")).toContain('"name": "first name"');
  });
});

describe("a revise in the repository", () => {
  const repository = (options: ResourceOptions = {}): string =>
    fileOf(emit([field("total", whole)], options), "repository.ts");

  it("is part of the contract wherever a record can be replaced", () => {
    const source = repository();

    expect(source).toContain(
      "revise: <Refusal>(id: OrderKey, change: OrderChange<Refusal>) => Promise<OrderRevision<Refusal>>;",
    );
    expect(source).toContain("export type OrderChange<Refusal> = (");
    expect(source).toContain('| Readonly<{ kind: "contended" }>;');
    expect(emit([field("total", whole)]).binding.publicTypes["repository"]).toEqual(
      expect.arrayContaining(["OrderChange", "OrderRevision"]),
    );
  });

  it("writes in memory only over the record it showed, and asks again when that one is gone", () => {
    const source = repository();

    expect(source).toContain("const ATTEMPTS = 5;");
    expect(source).toContain(
      'if (records.get(id) !== current) return left > 1 ? attempt(left - 1) : { kind: "contended" };',
    );
    expect(source).toContain("const written = await repository.update(id, changed.input);");
    // Named, so that a revise can ask it for the replace it ends in.
    expect(source).toContain("const repository: OrderRepository = {");
    expect(source).toContain("return repository;");
  });

  it("is not declared where nothing is replaced, and the repository is returned as it is written", () => {
    const source = repository({ operations: ["list", "read"] });
    const creating = repository({ operations: ["list", "read", "create"] });

    expect(source).not.toContain("revise");
    expect(source).not.toContain("OrderChange");
    expect(source).not.toContain("REVISE_ATTEMPTS");
    expect(source).toContain("return {\n");
    // Nor named where records are only created. It was, when a file of them
    // was stored a create at a time and asked the repository for its create;
    // every record of a file is now made before any is stored, by what makes
    // a create's, and nothing asks the repository for itself.
    expect(creating).not.toContain("revise");
    expect(creating).not.toContain("repository.create(");
    expect(creating).not.toContain("const repository: OrderRepository = {");
    expect(creating).toContain("return {\n");
    expect(creating).toContain("const file = inputs.map((input) => made(input));");
  });
});

describe("a resource with a unique constraint", () => {
  const short: FieldShape = { kind: "string", max: { value: 80 } };
  const unique = { unique: { within: [] } };
  const warned = (output: ServerKitOutput) =>
    output.diagnostics.map(({ severity, code }) => [severity, code]);

  it("takes no file of records, which is said where it is generated", () => {
    const output = emit([field("name", short, unique)]);

    expect(warned(output)).toEqual([["warning", "resource/import-left-out"]]);
    expect(output.diagnostics[0]?.message).toBe(
      'A create of Order takes no file of records (text/csv). It has a unique constraint ("x-formation-unique" on "name"), and the rows of a file are not held to one yet. Its list is still answered as CSV, and each record sent as JSON is held to the constraint.',
    );
    expect(fileOf(output, "handlers.ts")).not.toContain("createAll");
    expect(fileOf(output, "repository.ts")).not.toContain("createAll");
    // Nothing is left out of one that has no create, and nothing said.
    expect(
      warned(emit([field("name", short, unique)], { operations: ["list", "read", "update"] })),
    ).toEqual([]);
  });

  it("says nothing of one without, which is written as it was", () => {
    const output = emit([field("name", short)]);
    const holding = ({ files }: ServerKitOutput) =>
      files
        .filter(({ content }) => /UNIQUE|SHARED|spare:/.test(content))
        .map(({ path }) => path)
        .sort();

    expect(warned(output)).toEqual([]);
    expect(fileOf(output, "handlers.ts")).toContain("createAll");
    expect(holding(output)).toEqual([]);
    // What is looked for is there where there is a constraint.
    expect(holding(emit([field("name", short, unique)]))).toEqual([
      "example.ts",
      "handlers.ts",
      "repository.ts",
    ]);
  });

  it("tells a field and what it is unique within, and nothing of the value or of the record", () => {
    const handlers = fileOf(
      emit([
        field("team", short),
        field("year", whole),
        field("name", short, unique),
        field("code", short, { unique: { within: ["team", "year"] } }),
      ]),
      "handlers.ts",
    );

    expect(handlers).toContain('"Is already taken: send another value"');
    expect(handlers).toContain('"Is already taken for the same team and year: send another value"');
  });
});
