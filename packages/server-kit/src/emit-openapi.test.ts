import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Operation, Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { Guard, ServerKitOutput } from "./adapters.js";
import { DEFAULT_LIMIT, MAX_BODY_BYTES, MAX_LIMIT } from "./emit-handlers.js";
import { componentNames, describeResource, pathItems } from "./emit-openapi.js";
import { emitServerKit } from "./emit-server-kit.js";
import { serverNames } from "./names.js";

// The branches of the description the golden project's resources do not
// reach. That the description is *true* is asserted there: the document is
// validated as OpenAPI, and the server's real answers are validated against it
// (examples/golden-api/src/openapi.test.ts).

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "readOnly">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };

const resourceOf = (fields: readonly FieldNode[], options: ResourceOptions = {}): Resource => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const emit = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  openapi = true,
): ServerKitOutput =>
  emitServerKit({
    resource: resourceOf(fields, options),
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: "generated",
    openapi,
  });

const moduleOf = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
  emit(fields, options).files.find((file) => file.path === "openapi.ts")?.content ?? "";

const paths = (fields: readonly FieldNode[], options: ResourceOptions = {}) => {
  const resource = resourceOf(fields, options);

  return pathItems(resource, serverNames(resource));
};

type Described = Readonly<{
  responses: Readonly<Record<string, unknown>>;
  parameters?: readonly Readonly<{ name: string; schema: unknown }>[];
}>;

const statusesOf = (item: unknown, method: string): readonly string[] =>
  Object.keys((item as Readonly<Record<string, Described>>)[method]?.responses ?? {});

describe("when it is written", () => {
  it("is written only when asked for, and then it is in the binding and the index", () => {
    const without = emit([field("total", text)], {}, false);
    const asked = emit([field("total", text)]);

    expect(without.files.map((file) => file.path)).not.toContain("openapi.ts");
    expect(without.binding.openapiModule).toBeUndefined();
    expect(asked.files.map((file) => file.path)).toContain("openapi.ts");
    expect(asked.binding.openapiModule).toBe("openapi");
    expect(asked.binding.publicValues["openapi"]).toEqual(["orderOpenApi"]);
  });
});

describe("the names a description files its schemas under", () => {
  const OPERATIONS: readonly Operation[] = ["list", "read", "create", "update", "delete"];
  // Every set of operations a resource can have: thirty-one of them.
  const OPERATION_SETS: readonly (readonly Operation[])[] = Array.from({ length: 31 }, (_, at) =>
    OPERATIONS.filter((_operation, bit) => (((at + 1) >> bit) & 1) === 1),
  );
  // A key the schema declares, and one the server adds: the second has the
  // record without it filed beside the record.
  const KEYED: readonly (readonly FieldNode[])[] = [
    [field("id", text), field("total", text)],
    [field("total", text)],
  ];
  /** The keys of `schemas` in the module that was written, in the order they are written. */
  const written = (source: string): readonly string[] =>
    (source.slice(source.indexOf("schemas: {")).match(/^"(\w+)": /gm) ?? []).map((entry) =>
      entry.slice(1, entry.indexOf('"', 1)),
    );
  const every = OPERATION_SETS.flatMap((operations) =>
    KEYED.map((fields) => ({ operations, fields, resource: resourceOf(fields, { operations }) })),
  );

  it("are all among the names a project is told to hold apart, whatever the resource does", () => {
    // A project reads `componentNames` to refuse two resources that would
    // file one name. It was a list of five written where it was read, and an
    // `Order` that takes a file also files an `OrderRowIssue`: the name of
    // another resource's record, or of an `OrderRow`'s issue.
    const unlisted = every.flatMap(({ operations, fields, resource }) => {
      const listed = componentNames(resource, serverNames(resource));

      return written(moduleOf(fields, { operations }))
        .filter((name) => !listed.includes(name))
        .map((name) => `${operations.join(" ")}: ${name}`);
    });

    expect(unlisted).toEqual([]);
    // And the check reads something: a module files names, and these are they.
    expect(written(moduleOf([field("total", text)]))).toEqual([
      "Order",
      "OrderWithoutKey",
      "OrderInput",
      "OrderPatch",
      "OrderPage",
      "OrderIssue",
      "OrderRowIssue",
    ]);
  });

  it("are the same names where the description is worked out as data, for routes in another language", () => {
    expect(
      every.map(({ resource }) =>
        Object.keys(
          describeResource(resource, serverNames(resource), undefined, {
            reviseConflicts: false,
            files: true,
          }).schemas,
        ),
      ),
    ).toEqual(every.map(({ operations, fields }) => written(moduleOf(fields, { operations }))));
  });

  it("lists five whatever the resource does, and the other two only where they are filed", () => {
    const names = (fields: readonly FieldNode[], operations: readonly Operation[]) => {
      const resource = resourceOf(fields, { operations });

      return componentNames(resource, serverNames(resource));
    };
    const five = ["Order", "OrderInput", "OrderPatch", "OrderPage", "OrderIssue"];

    // Which of the five a description holds changes with the operations, and
    // a clash should not wait for the day one is added.
    expect(names([field("id", text), field("total", text)], ["delete"])).toEqual(five);
    // An issue of a row, where a create takes a file of records.
    expect(names([field("id", text), field("total", text)], ["create"])).toEqual([
      ...five,
      "OrderRowIssue",
    ]);
    // The record without its key, where the key is the server's to add.
    expect(names([field("total", text)], ["read"])).toEqual([...five, "OrderWithoutKey"]);
    // No name twice: a project compares lists, and one resource's own names
    // do not meet.
    expect(
      every.every(({ resource }) => {
        const listed = componentNames(resource, serverNames(resource));

        return listed.every((name, at) => listed.indexOf(name) === at);
      }),
    ).toBe(true);
  });
});

describe("the paths follow the operations", () => {
  it("documents, for each operation, the statuses its handler answers with", () => {
    const { collection, one } = paths([field("total", text)]);

    // A list answers 422 too: a query parameter it does not have is refused.
    expect(statusesOf(collection, "get")).toEqual(["200", "422"]);
    expect(statusesOf(collection, "post")).toEqual(["201", "400", "413", "415", "422"]);
    expect(statusesOf(one, "get")).toEqual(["200", "404"]);
    // What writes over a record can be held to a version of it: 412 where it
    // is not that one, and 409 where it was written to each time.
    expect(statusesOf(one, "put")).toEqual([
      "200",
      "400",
      "404",
      "409",
      "412",
      "413",
      "415",
      "422",
    ]);
    expect(statusesOf(one, "patch")).toEqual([
      "200",
      "400",
      "404",
      "409",
      "412",
      "413",
      "415",
      "422",
    ]);
    expect(statusesOf(one, "delete")).toEqual(["204", "404", "409", "412"]);
  });

  it("says what a body has to be called to be read, with the sentence the answer carries", () => {
    const { collection, one } = paths([field("total", text)]);
    const described = (item: unknown, method: string): string =>
      JSON.stringify(
        (
          item as Readonly<
            Record<string, Readonly<{ responses: Readonly<Record<string, unknown>> }>>
          >
        )[method]?.responses["415"],
      );

    // A create names both types it takes, and a replace the one.
    expect(described(collection, "post")).toContain("neither `application/json` nor `text/csv`");
    expect(described(one, "put")).toContain("was not `application/json`");
    expect(described(one, "put")).not.toContain("text/csv");
    expect(described(one, "patch")).toBe(described(one, "put"));
    ["post", "put"].forEach((method) => {
      const said = described(method === "post" ? collection : one, method);

      expect(said).toContain('"error":{"const":"unsupported_media_type"}');
      expect(said).toContain('"required":["error","message"]');
    });
  });

  it("says which version a record is, and where one is sent back", () => {
    const { collection, one } = paths([field("total", text)]);
    const headersOf = (item: unknown, method: string, status: string): readonly string[] =>
      Object.keys(
        (item as Record<string, { responses: Record<string, { headers?: object }> }>)[method]
          ?.responses[status]?.headers ?? {},
      );
    const asked = (method: string): unknown =>
      (one as Record<string, { parameters?: readonly { name: string; in: string }[] }>)[method]
        ?.parameters;

    expect(headersOf(one, "get", "200")).toEqual(["ETag"]);
    expect(headersOf(one, "put", "200")).toEqual(["ETag"]);
    expect(headersOf(one, "patch", "200")).toEqual(["ETag"]);
    expect(headersOf(collection, "post", "201")).toEqual(["Location", "ETag"]);
    // A page is many records and has no one version. It says how many the list
    // has, which a CSV has no other place for, and that it is answered by `Accept`.
    expect(headersOf(collection, "get", "200")).toEqual(["X-Total-Count", "Vary"]);
    expect(["put", "patch", "delete"].map((method) => asked(method))).toEqual(
      ["put", "patch", "delete"].map(() => [
        expect.objectContaining({ name: "If-Match", in: "header", required: false }),
      ]),
    );
    expect(asked("get")).toBeUndefined();
  });

  it("leaves out a path none of the operations uses", () => {
    const listOnly = paths([field("total", text)], { operations: ["list"] });
    const readOnly = paths([field("total", text)], { operations: ["read"] });

    expect(Object.keys(listOnly.collection ?? {})).toEqual(["get"]);
    expect(listOnly.one).toBeUndefined();
    expect(readOnly.collection).toBeUndefined();
    expect(Object.keys(readOnly.one ?? {})).toEqual(["parameters", "get"]);
  });

  it("says a create can conflict only when the client chooses the key", () => {
    const minted = paths([field("sku", text)], { key: "sku" });

    expect(statusesOf(minted.collection, "post")).toEqual([
      "201",
      "400",
      "409",
      "413",
      "415",
      "422",
    ]);
    // A key the server mints cannot already be taken.
    expect(statusesOf(paths([field("total", text)]).collection, "post")).not.toContain("409");
  });

  it("states the list's limits as the handlers enforce them", () => {
    const list = (paths([field("total", text)]).collection as Readonly<Record<string, Described>>)[
      "get"
    ];

    expect(list?.parameters?.find((parameter) => parameter.name === "limit")?.schema).toEqual({
      type: "integer",
      minimum: 1,
      maximum: MAX_LIMIT,
      default: DEFAULT_LIMIT,
    });
  });

  it("states the size a body is refused past as the handlers declare it", () => {
    const create = (
      paths([field("total", text)]).collection as Readonly<Record<string, Described>>
    )["post"];

    // One number, the handlers': a description that named its own could state
    // a limit no binding enforces.
    expect(JSON.stringify(create?.responses["413"])).toContain(`over ${MAX_BODY_BYTES} bytes`);
    expect(JSON.stringify(create?.responses["413"])).toContain('{"const":"too_large"}');
  });
});

describe("a filter, described", () => {
  it("lists the words of a field of choices, and is its kind for any other", () => {
    const choices: FieldShape = {
      kind: "enum",
      options: ["low", "high"].map((value) => ({ value, label: value })),
    };
    const resource = resourceOf([
      field("title", text),
      field("priority", choices),
      field("done", { kind: "boolean" }),
    ]);
    const { collection } = describeResource(resource, serverNames(resource), undefined, {
      reviseConflicts: false,
      files: true,
    });
    const { get } = JSON.parse(JSON.stringify(collection)) as Readonly<{
      get: Readonly<{ parameters: readonly Readonly<{ name: string; schema: unknown }>[] }>;
    }>;
    const schemas = Object.fromEntries(get.parameters.map(({ name, schema }) => [name, schema]));

    expect(schemas["priority"]).toEqual({ type: "string", enum: ["low", "high"] });
    expect(schemas["title"]).toEqual({ type: "string" });
    expect(schemas["done"]).toEqual({ type: "boolean" });
  });
});

describe("the ends of a range, described", () => {
  type Parameter = Readonly<{ name: string; in: string; description?: string; schema: unknown }>;

  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
  const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
  const parameters = (
    fields: readonly FieldNode[],
    options: ResourceOptions = {},
  ): readonly Parameter[] =>
    (
      (paths(fields, options).collection as Readonly<Record<string, unknown>> | undefined)?.[
        "get"
      ] as Readonly<{ parameters?: readonly Parameter[] }> | undefined
    )?.parameters ?? [];
  const order = [
    field("status", text),
    field("total", whole),
    field("price", { kind: "number", integer: false }),
    field("dueOn", day, { optional: true }),
    field("createdAt", instant, { readOnly: true }),
  ];

  it("are two parameters for each range, after the filters and in the schema's order", () => {
    // What pages and sorts the list, then what narrows it to a value, then
    // the ranges: the order every reader of `rangeFields` has them in.
    expect(parameters(order).map(({ name }) => name)).toEqual([
      "limit",
      "offset",
      "after",
      "sort",
      "status",
      "total",
      "total.from",
      "total.to",
      "price.from",
      "price.to",
      "dueOn.from",
      "dueOn.to",
      "createdAt.from",
      "createdAt.to",
      // Then what a field's text contains.
      "status.contains",
    ]);
    expect(parameters(order).every((parameter) => parameter.in === "query")).toBe(true);
  });

  it("say what a field's text contains, by the rule, in a line, at most 200 characters of it", () => {
    const asked = parameters(order).find((parameter) => parameter.name === "status.contains");

    expect(asked?.schema).toEqual({ type: "string", maxLength: 200 });
    expect(asked?.description).toBe(
      "Only the orders whose `status` contains this text, anywhere in it. The letters A to Z match in either case, and nothing else is folded or normalised (an accented letter does not match its capital), and no character is a pattern. One that holds nothing there is left out, and empty text matches every one that holds some.",
    );
  });

  it("are each described by a schema of the field's own kind", () => {
    const schemaOf = (name: string): unknown =>
      parameters(order).find((parameter) => parameter.name === name)?.schema;

    expect(schemaOf("total.from")).toEqual({ type: "integer" });
    expect(schemaOf("price.to")).toEqual({ type: "number" });
    expect(schemaOf("dueOn.from")).toEqual({ type: "string", format: "date" });
    expect(schemaOf("createdAt.to")).toEqual({ type: "string", format: "date-time" });
    // Both ends of one range are described alike.
    expect(schemaOf("total.to")).toEqual(schemaOf("total.from"));
  });

  it("say in a line which end each is, that it is in the range, and what a blank is", () => {
    const said = (name: string): string | undefined =>
      parameters(order).find((parameter) => parameter.name === name)?.description;

    expect(said("total.from")).toBe(
      "Only the orders that hold at least this in `total`, this value included. One that holds nothing there is left out.",
    );
    expect(said("total.to")).toBe(
      "Only the orders that hold at most this in `total`, this value included. One that holds nothing there is left out.",
    );
    // What a schema cannot say of text: how it is spelled, and how finely it
    // is compared.
    expect(said("dueOn.from")).toBe(
      "Only the orders that hold at least this in `dueOn`, this value included. One that holds nothing there is left out. A day, as YYYY-MM-DD.",
    );
    expect(said("createdAt.to")).toBe(
      "Only the orders that hold at most this in `createdAt`, this value included. One that holds nothing there is left out. A date and time in UTC, ending in Z, compared to the millisecond.",
    );
  });

  it("are left out where the name already means a filter, and where there is no list", () => {
    // `total.from` is a field here, and `?total.from=5` the records that hold 5 in it.
    const taken = parameters([field("total", whole), field("total.from", whole)]);

    expect(taken.map(({ name }) => name)).toEqual([
      "limit",
      "offset",
      "after",
      "sort",
      "total",
      "total.from",
      "total.from.from",
      "total.from.to",
    ]);
    // The one parameter of that name is the filter: described as one, once.
    expect(taken.filter(({ name }) => name === "total.from")).toHaveLength(1);
    expect(taken.find(({ name }) => name === "total.from")?.description).not.toContain("at least");
    expect(taken.map(({ name }) => name)).not.toContain("total.to");

    expect(paths(order, { operations: ["read", "create"] }).collection).not.toHaveProperty("get");
  });

  it("come after the cursor a list is read on from, which is described with the page's `next`", () => {
    const after = parameters(order).find(({ name }) => name === "after");

    expect(after?.in).toBe("query");
    expect(after?.schema).toEqual({ type: "string" });
    expect(after?.description).toContain("the `next` a page of this list answered");
    expect(after?.description).toContain("refused with `offset`");
    // What reading on promises, and no more than that.
    expect(after?.description).toContain(
      "Read this way to its end, a list shows once every one of the orders that was there when the reading began and is still there. One written meanwhile may be shown or not.",
    );
    expect(after?.description).not.toContain("whatever has been written");

    // How a list is watched for new records turns on where one lands in the
    // list's own order. Reading on from an earlier `next` was once said of
    // every list, and is so only where a record is stamped with its moment:
    // with no stamp a new key is as likely before a place as after it.
    const watched = (...stamps: readonly FieldNode[]): string =>
      parameters([field("total", whole), ...stamps]).find(({ name }) => name === "after")
        ?.description ?? "";

    expect(watched(field("createdAt", instant, { readOnly: true }))).toContain(
      "With no `sort` a new one is usually after the place reached, so to watch a list for new ones read on with no `sort` from an earlier `next` and drop what was already seen. A cursor is good for",
    );
    expect(watched()).toContain(
      "With no `sort` the list is in the order of its keys, and a new one lands anywhere in it: to watch a list for new ones, read it again, and not on from a `next` that was kept. A cursor is good for",
    );
    expect(watched()).not.toContain("earlier `next`");
    expect(watched(field("createdOn", day, { readOnly: true }))).toContain(
      "With no `sort` the list goes by the day each was made and then by its key, so a new one is anywhere among those of its day: to watch a list for new ones, read it again, and not on from a `next` that was kept. A cursor is good for",
    );

    // Every order of this list has a cursor: its one field of text is short.
    const source = moduleOf([field("status", { kind: "string", max: { value: 20 } })]);

    // Not among what a page has to have: the last page has none.
    expect(source).toContain(
      '"next":{"type":"string","description":"A cursor for the page after this one, to be sent back as `after`. There exactly when at least one more follows this page in the order the list is in."}},"required":["items","total"]}',
    );
    expect(source).not.toContain("has no cursor");
  });

  it("name the sorts a list has no cursor under, where `next`, `after` and `sort` are described", () => {
    // `status` and `notes` are text with no maximum, and `code` is held to
    // a length a cursor has room for.
    const long = [
      field("status", text),
      field("code", { kind: "string", max: { value: 20 } }),
      field("notes", text),
    ];
    const described = (name: string): string =>
      parameters(long).find((parameter) => parameter.name === name)?.description ?? "";

    expect(described("after")).toContain(
      "Refused under a `sort` by `status` or `notes`: no page in that order gives a cursor, and it is read on by `offset`.",
    );
    expect(described("sort")).toContain(
      "By `status` or `notes` the list has no cursor, since a cursor holds the value and text with no maximum length, or one over 256 characters, would make it too long to send back: such a list is read on by `offset`.",
    );
    expect(moduleOf(long)).toContain(
      "There exactly when at least one more follows this page in the order the list is in. Never under a `sort` by `status` or `notes`, which has no cursor: there a page says nothing of what follows it, and `total` says how far the list goes.",
    );
    // One is named alone, and three with a comma.
    expect(
      parameters([field("notes", text)]).find(({ name }) => name === "after")?.description,
    ).toContain("under a `sort` by `notes`:");
    expect(
      parameters([field("a", text), field("b", text), field("c", text)]).find(
        ({ name }) => name === "after",
      )?.description,
    ).toContain("under a `sort` by `a`, `b` or `c`:");
  });

  it("leave `after` and `next` out where no order has a cursor, and say why at `offset`", () => {
    // The key is text with no maximum, and every cursor would hold it.
    const keyed = [field("slug", text), field("code", { kind: "string", max: { value: 20 } })];
    const listed = parameters(keyed, { key: "slug" });

    expect(listed.map(({ name }) => name)).toEqual([
      "limit",
      "offset",
      "sort",
      "slug",
      "code",
      "slug.contains",
      "code.contains",
    ]);
    expect(listed.find(({ name }) => name === "offset")?.description).toBe(
      "How many to skip, which is the one way to say where a page starts: `total` says how far the list goes. This list has no cursor (a page has no `next`, and `after` is refused), since a cursor holds the key, and the key is text with no maximum length, or one over 256 characters, which would make a cursor too long to send back.",
    );
    expect(listed.find(({ name }) => name === "sort")?.description).not.toContain("cursor");
    expect(moduleOf(keyed, { key: "slug" })).not.toContain("A cursor for the page after this one");
    // A key held to the cap is described as it was.
    const capped = parameters([field("slug", { kind: "string", max: { value: 256 } })], {
      key: "slug",
    });

    expect(capped.map(({ name }) => name)).toContain("after");
    expect(capped.find(({ name }) => name === "offset")?.description).toBe(
      "How many to skip. Not with `after`, which is another way to say where a page starts.",
    );
  });

  it("describe a uuid a list is narrowed by as one", () => {
    const thread = parameters([
      field("thread", { kind: "string", format: "uuid" }, { optional: true }),
    ]).find(({ name }) => name === "thread");

    expect(thread?.schema).toEqual({ type: "string", format: "uuid" });
  });

  it("are there for a list that nothing else narrows", () => {
    expect(
      parameters([field("price", { kind: "number", integer: false })]).map(({ name }) => name),
    ).toEqual(["limit", "offset", "after", "sort", "price.from", "price.to"]);
  });
});

describe("the key", () => {
  const keyOf = (fields: readonly FieldNode[], options: ResourceOptions = {}): unknown =>
    (paths(fields, options).one as Described | undefined)?.parameters?.[0]?.schema;

  it("is described in the path as what the handlers will read it as", () => {
    expect(keyOf([field("total", text)])).toEqual({ type: "string", format: "uuid" });
    expect(keyOf([field("id", whole, { readOnly: true })])).toEqual({
      type: "integer",
      minimum: 0,
    });
    expect(keyOf([field("sku", text)], { key: "sku" })).toEqual({ type: "string" });
  });

  it("is a path parameter named after the resource, in the template and in its description", () => {
    const source = moduleOf([field("total", text)]);
    const one = paths([field("total", text)]).one as Described | undefined;

    // The name the bindings read the key by. A template that named another
    // would describe a path parameter the path does not have.
    expect(source).toContain("[`${mount}/{orderKey}`]: ");
    expect(one?.parameters?.[0]?.name).toBe("orderKey");
    expect(source).not.toContain("/{id}");
  });

  it("is merged into the record's schema when the server added it", () => {
    const added = moduleOf([field("total", text)]);

    expect(added).toContain(
      'properties: { id: {"type":"string","format":"uuid"}, ...record.properties },',
    );
    expect(added).toContain('required: ["id", ...(record.required ?? [])],');
    // Not joined on with allOf: the validator's schema allows no property but
    // its own, and nothing could satisfy both.
    expect(added).not.toContain("allOf");
  });

  it("is added to the object the validator describes, whose own schema is published beside it", () => {
    const added = moduleOf([field("total", text)]);

    // A reference inside the validator's schema means the validator's schema.
    // Pointed at the record, a tree's children would each be required to
    // carry a key, which the server adds to the record and nowhere else.
    expect(added).toContain('const own = described(orderSchema, "output", "OrderWithoutKey");');
    expect(added).toContain("const record = objectOf(own);");
    expect(added).toContain('"OrderWithoutKey": own,');
  });

  it("is left to the validator when the schema declares it", () => {
    const declared = moduleOf([field("sku", text)], { key: "sku" });

    expect(declared).toContain('"Order": described(orderSchema, "output", "Order"),');
    expect(declared).not.toContain("...record.properties");
    // Nothing is added, so nothing is built from the validator's schema and
    // nothing is published twice.
    expect(declared).not.toContain("const record");
    expect(declared).not.toContain("const own = described(");
    expect(declared).not.toContain("WithoutKey");
  });
});

type Schema = Readonly<Record<string, unknown>>;

type Helpers = Readonly<{
  placed: (schema: unknown, at: string) => unknown;
  objectOf: (schema: Schema) => Schema;
  described: (schema: unknown, io: "input" | "output", name: string) => Schema;
}>;

/**
 * The helpers a generated module places a schema with, run.
 *
 * They are emitted as text, and what they have to get right is what they do
 * with a schema, which no assertion about text can show. So the text is taken
 * from a real module, compiled the way the project it lands in would compile
 * it, and called. The one thing they take from zod is the schema itself, so
 * `z` is stood in for by whatever `written` says `z.toJSONSchema` returned.
 */
const helpers = (written: Schema = {}): Helpers => {
  const source = moduleOf([field("total", text)]);
  const emitted = source.slice(source.indexOf("/**"), source.indexOf("export const orderOpenApi"));
  const script = ts.transpileModule(emitted, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;

  return new Function("z", `${script}\nreturn { placed, objectOf, described };`)({
    toJSONSchema: () => ({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      ...written,
    }),
  }) as Helpers;
};

// Each schema below is what Zod 4 writes for the shape named, copied from
// `z.toJSONSchema`, so that the helpers are held to real input.
describe("a schema's references, once it is part of a document", () => {
  const AT = "#/components/schemas/CategoryWithoutKey";
  const { placed, objectOf } = helpers();

  it("point at the schema where it now lives, for a schema that contains itself", () => {
    // z.object({ name, get children() { return z.array(category) } })
    const tree = {
      type: "object",
      properties: { name: { type: "string" }, children: { type: "array", items: { $ref: "#" } } },
      required: ["name", "children"],
      additionalProperties: false,
    };

    // Left as `#`, this is the whole OpenAPI document: valid as a schema, and
    // satisfied by anything at all.
    expect(placed(tree, AT)).toEqual({
      ...tree,
      properties: { name: { type: "string" }, children: { type: "array", items: { $ref: AT } } },
    });
    // The schema it was handed is not changed.
    expect(tree.properties.children.items.$ref).toBe("#");
  });

  it("point into the schema's own `$defs`, for a part it names", () => {
    // z.object({ billing: address, shipping: address }), address.meta({ id: "Address" })
    const customer = {
      type: "object",
      properties: { billing: { $ref: "#/$defs/Address" }, shipping: { $ref: "#/$defs/Address" } },
      $defs: {
        Address: { type: "object", properties: { next: { $ref: "#/$defs/Address" } } },
      },
    };

    // Left as written, `#/$defs/Address` leads nowhere in the document.
    expect(placed(customer, AT)).toEqual({
      type: "object",
      properties: {
        billing: { $ref: `${AT}/$defs/Address` },
        shipping: { $ref: `${AT}/$defs/Address` },
      },
      $defs: {
        Address: { type: "object", properties: { next: { $ref: `${AT}/$defs/Address` } } },
      },
    });
  });

  it("are found wherever a schema can stand: in a list of alternatives, a tuple, a negation", () => {
    const schema = {
      anyOf: [{ $ref: "#" }, { type: "null" }],
      prefixItems: [{ $ref: "#/$defs/__schema0" }],
      not: { $ref: "#" },
      additionalProperties: { $ref: "#" },
    };

    expect(placed(schema, AT)).toEqual({
      anyOf: [{ $ref: AT }, { type: "null" }],
      prefixItems: [{ $ref: `${AT}/$defs/__schema0` }],
      not: { $ref: AT },
      additionalProperties: { $ref: AT },
    });
  });

  it("are told from a field that only shares a keyword's name", () => {
    // Under `properties` a key is a field's name. A field called `default` or
    // `enum` holds a schema like any other field, and one called `$ref` is not
    // a reference.
    const schema = {
      type: "object",
      properties: {
        default: { $ref: "#/$defs/Address" },
        enum: { type: "array", items: { $ref: "#" } },
        properties: { $ref: "#" },
        $ref: { type: "string" },
      },
    };

    expect(placed(schema, AT)).toEqual({
      type: "object",
      properties: {
        default: { $ref: `${AT}/$defs/Address` },
        enum: { type: "array", items: { $ref: AT } },
        properties: { $ref: AT },
        $ref: { type: "string" },
      },
    });
  });

  it("are told from a value that only looks like one", () => {
    // What a keyword like `default` holds is a value of the field, not a
    // schema. Respelling a `$ref` in it would change what the default is.
    const schema = {
      type: "object",
      default: { $ref: "#/home" },
      const: { $ref: "#" },
      enum: [{ $ref: "#/a" }],
      examples: [{ $ref: "#/$defs/Address" }],
      example: { $ref: "#" },
    };

    expect(placed(schema, AT)).toEqual(schema);
  });

  it("are left alone when they are not one of the two spellings Zod writes", () => {
    // A reference written by hand, with `.meta({ $ref })`: to another document,
    // or to somewhere in this one. Either already says where it leads, and the
    // second would be broken by being moved.
    const schema = {
      properties: {
        other: { $ref: "https://example.com/schemas/other.json" },
        money: { $ref: "#/components/schemas/Money" },
      },
    };

    expect(placed(schema, AT)).toEqual(schema);
  });

  describe("and the object a key is added to", () => {
    const address = { type: "object", properties: { street: { type: "string" } } };

    it("is the schema itself, without the parts it only refers to", () => {
      const plain = { type: "object", properties: { name: { type: "string" } }, $defs: {} };

      expect(objectOf(plain)).toEqual({ type: "object", properties: { name: { type: "string" } } });
    });

    it("is what a named schema's reference leads to", () => {
      // z.object({ total, billing: address }).meta({ id: "Invoice" }): the
      // schema is a reference and nothing else. A key added beside it would be
      // refused by `additionalProperties: false` on what it leads to.
      const invoice = {
        type: "object",
        properties: { total: { type: "number" }, billing: { $ref: `${AT}/$defs/Address` } },
        required: ["total", "billing"],
        additionalProperties: false,
      };

      expect(
        objectOf({ $ref: `${AT}/$defs/Invoice`, $defs: { Invoice: invoice, Address: address } }),
      ).toEqual(invoice);
    });

    it("keeps what the schema says beside its reference", () => {
      // .meta({ id: "Named" }).describe("root says"), and .readonly()
      const named = { type: "object", description: "A named thing" };

      expect(
        objectOf({
          description: "root says",
          readOnly: true,
          $ref: `${AT}/$defs/Named`,
          $defs: { Named: named },
        }),
      ).toEqual({ type: "object", description: "root says", readOnly: true });
    });

    it("follows a name that leads to another name", () => {
      // z.lazy(() => b).meta({ id: "A" }), where b has the id "B"
      const chained = {
        $ref: `${AT}/$defs/A`,
        $defs: { A: { $ref: `${AT}/$defs/B` }, B: address },
      };

      expect(objectOf(chained)).toEqual(address);
    });

    it("reads a name the way a JSON pointer spells it", () => {
      // .meta({ id: "a/b~c" }) is referred to as "#/$defs/a~1b~0c"
      expect(objectOf({ $ref: `${AT}/$defs/a~1b~0c`, $defs: { "a/b~c": address } })).toEqual(
        address,
      );
    });

    it("stops at a name that leads back to itself", () => {
      const looped = { $ref: `${AT}/$defs/A`, $defs: { A: { $ref: `${AT}/$defs/A` } } };

      expect(objectOf(looped)).toEqual({});
    });
  });

  describe("and a validator, described", () => {
    it("is a schema without the dialect a standalone schema announces", () => {
      const plain = { type: "object", properties: { name: { type: "string" } } };

      expect(helpers(plain).described(undefined, "output", "Order")).toEqual(plain);
    });

    it("is never only a reference into its own parts, which is how a named schema is written", () => {
      // z.object({ name, billing: address }).meta({ id: "Customer" })
      const written = {
        $ref: "#/$defs/Customer",
        $defs: {
          Customer: {
            type: "object",
            properties: { name: { type: "string" }, billing: { $ref: "#/$defs/Address" } },
            required: ["name", "billing"],
          },
          Address: { type: "object", properties: { street: { type: "string" } } },
        },
      };
      const customer = {
        type: "object",
        properties: {
          name: { type: "string" },
          billing: { $ref: "#/components/schemas/CustomerInput/$defs/Address" },
        },
        required: ["name", "billing"],
      };

      // A reader that puts a reference's target where the reference was takes
      // `$defs` away with it, and then `.../$defs/Address` leads nowhere. As
      // the object itself, with its parts beside it, every reference resolves
      // however the document is read.
      expect(helpers(written).described(undefined, "input", "CustomerInput")).toEqual({
        ...customer,
        $defs: {
          Customer: customer,
          Address: { type: "object", properties: { street: { type: "string" } } },
        },
      });
    });
  });
});

describe("what the module imports", () => {
  it("asks the validators, and restates no field", () => {
    const source = moduleOf([
      field("total", text),
      field("notes", { kind: "array", of: text }, { optional: true }),
    ]);

    expect(source).toContain('const own = described(orderSchema, "output", "OrderWithoutKey");');
    expect(source).toContain('"OrderInput": described(orderInputSchema, "input", "OrderInput"),');
    expect(source).not.toContain("notes");
  });

  it("names a field once more only as a parameter that narrows the list", () => {
    const source = moduleOf([field("total", text), field("gift", { kind: "boolean" })]);

    expect(source.match(/name"?: ?"total"/g)).toHaveLength(1);
    expect(source.match(/name"?: ?"gift"/g)).toHaveLength(1);
  });

  it("imports the input validator only when a body is read", () => {
    const readOnly = moduleOf([field("total", text)], { operations: ["list", "read"] });
    const unlisted = moduleOf([field("total", text)], { operations: ["read"] });

    expect(readOnly).not.toContain("orderInputSchema");
    // A list refuses a query with issues, so the issue is described with it.
    expect(readOnly).toContain("OrderIssue");
    expect(unlisted).not.toContain("OrderIssue");
    expect(readOnly).toContain('import { orderSchema } from "./schema";');
  });

  it("imports nothing at all when no operation answers with a record or reads a body", () => {
    const deleteOnly = moduleOf([field("total", text)], { operations: ["delete"] });

    // An unused import is a compile error in the project this lands in.
    expect(deleteOnly).not.toContain("import ");
    expect(deleteOnly).not.toContain("const placed");
    expect(deleteOnly).toContain("schemas: {\n},");
  });
});

describe("what the module says of itself", () => {
  it("does not promise that the document allows only what the server accepts", () => {
    const source = moduleOf([field("total", text)]);

    // It used to say the document "cannot describe a body the server would not
    // accept". A refinement has no JSON Schema form, so an authored validator
    // with one refuses bodies its own description allows.
    expect(source).not.toContain("cannot describe a body");
    expect(source).toContain("A rule it has none for (a refinement, a");
    expect(source).toContain("body this document allows can still be answered with a 422.");
  });
});

describe("a revise, described", () => {
  it("takes a body made from the input's own description, with nothing required", () => {
    const source = moduleOf([field("total", text)]);

    expect(source).toContain(
      '"OrderPatch": revisable(described(orderInputSchema, "input", "OrderPatch")),',
    );
    expect(source).toContain("required: _required,");
    expect(source).toContain('{ anyOf: [property, { type: "null" }] },');
    expect(source).toMatch(/operationId"?: ?"reviseOrder"/);
  });

  it("is not described without an update", () => {
    const source = moduleOf([field("total", text)], { operations: ["list", "read", "create"] });

    expect(source).not.toContain("revisable");
    expect(source).not.toContain("OrderPatch");
    expect(source).not.toContain("reviseOrder");
  });
});

describe("which records a caller is given, described", () => {
  // The description says what a caller may be answered, and no more of why
  // than a caller is told: a record that is not theirs and one there is not
  // are one 404, described as one.
  type Answered = Readonly<Record<string, Readonly<{ description?: string }>>>;

  const signedIn = { kind: "signed-in" } as const;
  const everyone = {
    list: signedIn,
    read: signedIn,
    create: signedIn,
    update: signedIn,
    delete: signedIn,
  };
  const fields: readonly FieldNode[] = [
    field("title", text),
    field("members", { kind: "array", of: text }),
    { ...field("author", text, { readOnly: true }), caller: "creator" },
  ];
  const answers = (
    records: Guard["records"],
    access: Guard["access"] = everyone,
  ): Readonly<Record<string, Answered>> => {
    const resource = resourceOf(fields);
    const { collection, one } = pathItems(resource, serverNames(resource), {
      access,
      challenge: "Bearer",
      ...(records === undefined ? {} : { records }),
    });
    const responses = (item: unknown, method: string): Answered =>
      ((item as Readonly<Record<string, Described>>)[method]?.responses ?? {}) as Answered;

    return {
      list: responses(collection, "get"),
      create: responses(collection, "post"),
      read: responses(one, "get"),
      update: responses(one, "put"),
      delete: responses(one, "delete"),
    };
  };
  const hidden = {
    read: { kind: "list-field", field: "members" },
    update: { kind: "caller-field", field: "author" },
    delete: { kind: "caller-field", field: "author" },
    seen: [],
  } as const;
  const NOT_STORABLE =
    "is known by a name no record can be kept under (it is too long, or holds what storage cannot)";

  it("says a 404 is one answer for a record that is not the caller's and one there is not", () => {
    const said = answers(hidden);

    expect(
      ["read", "update", "delete"].map((operation) => said[operation]?.["404"]?.description),
    ).toEqual(
      Array.from(
        { length: 3 },
        () => "No order has that key, or none the caller is given: the two are one answer.",
      ),
    );
    expect(answers(undefined)["read"]?.["404"]?.description).toBe("No order has that key.");
  });

  it("says what a 403 can mean for each operation: a write that is not theirs, a name that cannot be kept", () => {
    const said = answers(hidden);

    expect(said["update"]?.["403"]?.description).toBe(
      `The caller is identified, and is given the order, which is not theirs to change, or ${NOT_STORABLE}.`,
    );
    expect(said["delete"]?.["403"]?.description).toBe(
      `The caller is identified, and is given the order, which is not theirs to delete, or ${NOT_STORABLE}.`,
    );
    // Nothing is refused for whose it is where a caller is only shown their own.
    expect(
      ["list", "read", "create"].map((operation) => said[operation]?.["403"]?.description),
    ).toEqual(Array.from({ length: 3 }, () => `The caller is identified, and ${NOT_STORABLE}.`));
  });

  it("puts a role beside it where the operation asks for one too", () => {
    const said = answers(hidden, {
      ...everyone,
      delete: { kind: "roles", roles: ["maintainer"] },
    });

    expect(said["delete"]?.["403"]?.description).toBe(
      `The caller is identified, and holds no role this is open to, or is given the order, which is not theirs to delete, or ${NOT_STORABLE}.`,
    );
  });

  it("describes no 403 where whoever is signed in may, and nothing is kept of who they are", () => {
    const plain = resourceOf(fields.slice(0, 2));
    const { one } = pathItems(plain, serverNames(plain), { access: everyone, challenge: "Bearer" });

    expect(statusesOf(one, "put")).not.toContain("403");
    expect(statusesOf(one, "get")).toContain("401");
  });
});

describe("a resource whose state has moves", () => {
  // That real answers are as described is asserted where there are answers:
  // `examples/golden-api/src/moved.test.ts` holds each to this by Ajv.
  const status: FieldNode = {
    ...field("status", {
      kind: "enum",
      options: ["draft", "submitted", "approved"].map((value) => ({ value, label: value })),
    }),
    defaultValue: "draft",
    moves: [
      { from: "draft", to: "submitted" },
      { from: "submitted", to: "approved" },
    ],
  };
  const fields = [field("title", text), status];
  const signedIn = { kind: "signed-in" } as const;
  const guard = (moves: NonNullable<Guard["moves"]>): Guard => ({
    access: {
      list: signedIn,
      read: signedIn,
      create: signedIn,
      update: signedIn,
      delete: signedIn,
    },
    challenge: "Bearer",
    moves,
  });
  type Said = Readonly<{
    description?: string;
    responses: Readonly<
      Record<
        string,
        Readonly<{
          description: string;
          content?: Readonly<Record<string, Readonly<{ schema: unknown }>>>;
        }>
      >
    >;
  }>;
  const one = (fieldsOf: readonly FieldNode[], guarded?: Guard): Readonly<Record<string, Said>> => {
    const resource = resourceOf(fieldsOf);

    return pathItems(resource, serverNames(resource), guarded).one as unknown as Readonly<
      Record<string, Said>
    >;
  };
  const conflict = (said: Said | undefined): unknown =>
    said?.responses["409"]?.content?.["application/json"]?.schema;
  const NOT_A_MOVE = {
    type: "object",
    properties: {
      error: { const: "not_a_move" },
      field: { const: "status" },
      from: { type: "string", description: "The word the record holds." },
      moves: {
        type: "array",
        items: { enum: ["draft", "submitted", "approved"] },
        description: "Each word that may follow it. None, where it is where a record ends.",
      },
    },
    required: ["error", "field", "from", "moves"],
  };
  const CONFLICT = {
    type: "object",
    properties: { error: { const: "conflict" } },
    required: ["error"],
  };

  it("describes both bodies a replace's 409 and a revise's can have", () => {
    const said = one(fields);

    expect(conflict(said["put"])).toEqual({ oneOf: [NOT_A_MOVE, CONFLICT] });
    expect(conflict(said["patch"])).toEqual({ oneOf: [NOT_A_MOVE, CONFLICT] });
    expect(said["put"]?.responses["409"]?.description).toContain("`not_a_move`");
    expect(said["put"]?.responses["409"]?.description).toContain("`conflict`");
  });

  it("leaves a delete's 409 as it was: a delete moves nothing", () => {
    const { moves: _moves, ...unmoving } = status;

    expect(one(fields)["delete"]).toEqual(one([field("title", text), unmoving])["delete"]);
  });

  it("says in a replace and in a revise that the state changes only by a move", () => {
    const said = one(fields);
    const sentence =
      "`status` is the record's state: it changes only to a word that may follow the one held, and stays as it is otherwise.";

    expect(said["put"]?.description).toContain(sentence);
    expect(said["patch"]?.description).toContain(sentence);
    expect(said["get"]?.description ?? "").not.toContain("the record's state");
  });

  it("says what a replace does with a state left out only where a body may leave it out", () => {
    const back = 'Left out of the body, it is asked to go back to "draft"';
    const held = "The body has to hold it: one without it is not valid";
    const optional = one([field("title", text), { ...status, optional: true }]);
    const required = one([field("title", text), { ...status, optional: false }]);

    expect(optional["put"]?.description).toContain(back);
    expect(optional["put"]?.description).not.toContain(held);
    // Required, a body without it is a 422 before any move is asked.
    expect(required["put"]?.description).toContain(held);
    expect(required["put"]?.description).not.toContain(back);
    // A revise keeps what it does not name, either way.
    expect(optional["patch"]?.description).toContain("Left out of the body, it is not changed.");
    expect(required["patch"]?.description).toContain("Left out of the body, it is not changed.");
  });

  it("describes the 403 a move's roles can add, where an update alone would have none", () => {
    const approvers = [{ to: "approved", grant: { kind: "roles", roles: ["approver"] } }] as const;

    expect(Object.keys(one(fields, guard([]))["patch"]?.responses ?? {})).not.toContain("403");
    expect(one(fields, guard(approvers))["patch"]?.responses["403"]?.description).toContain(
      "holds no role that may move it to the word asked for",
    );
    expect(one(fields, guard(approvers))["put"]?.responses["403"]?.description).toContain(
      "holds no role that may move it to the word asked for",
    );
    // Of an update only: no other operation moves a record.
    expect(Object.keys(one(fields, guard(approvers))["delete"]?.responses ?? {})).not.toContain(
      "403",
    );
  });

  it("describes nothing of moves for a resource whose schema lists none", () => {
    const { moves: _moves, ...unmoving } = status;

    expect(JSON.stringify(one([field("title", text), unmoving]))).not.toContain("not_a_move");
    expect(JSON.stringify(one([field("title", text), unmoving]))).not.toContain("record's state");
  });
});
