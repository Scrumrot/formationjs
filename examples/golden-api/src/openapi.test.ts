import { Validator } from "@seriousme/openapi-schema-validator";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

import { createApp, memoryRepositories, openApi, resources } from "./express/app";
// The size a body is refused past is the handlers' to declare.
import { MAX_BODY_BYTES } from "./express/orders/handlers";
import type { TicketManaged } from "./express/tickets";
import type { Ask } from "./serving";
import { listening } from "./serving";

// The API's description of itself, held to the one standard a description has:
// it is true. Two things are checked that a hand-kept document gets wrong.
//
// That it is a well-formed OpenAPI 3.1 document, by the specification's own
// schema. And that it says what the server does: the app is asked real
// questions over HTTP, and every answer is validated, by a JSON Schema
// validator that knows nothing of formation, against the schema the document
// gives for that path, method and status.

const INFO = { title: "Golden API", version: "1.2.3" };

const managed = (): TicketManaged => ({ status: "open" });

const document = openApi(INFO);

const ajv = new Ajv2020({ strict: false, allErrors: true });

addFormats(ajv);
// The whole document, so that a schema in it is addressed by where it is, and
// the references inside it resolve the way a reader of the document would.
ajv.addSchema(document, "api");

/** One segment of a JSON pointer, inside a URI fragment. */
const segment = (text: string): string =>
  encodeURIComponent(text.replace(/~/g, "~0").replace(/\//g, "~1"));

const pointerTo = (...segments: readonly string[]): string =>
  `api#/${segments.map(segment).join("/")}`;

type Operation = Readonly<{ responses: Readonly<Record<string, Readonly<{ content?: unknown }>>> }>;

const operationAt = (template: string, method: string): Operation | undefined =>
  (document.paths[template] as Readonly<Record<string, Operation>> | undefined)?.[method];

type Mounted = (typeof resources)[number];

/**
 * The path parameter each resource's key is read by. It is the resource's own
 * name and never `id`: a route mounted below another route's `:id` could be
 * handed that one in place of its own. Written out here, and not worked out
 * from the document, so that the document is held to it.
 */
const KEYS: Readonly<Record<Mounted, string>> = {
  orders: "orderKey",
  products: "productKey",
  books: "bookKey",
  tickets: "ticketKey",
  meetings: "meetingKey",
  devices: "deviceKey",
  seats: "seatKey",
  tags: "tagKey",
  categories: "categoryKey",
  customers: "customerKey",
};

/** The path of one record, as the document spells it: `/orders/{orderKey}`. */
const one = (resource: Mounted): string => `/${resource}/{${KEYS[resource]}}`;

type Answered = Readonly<{ status: number; body: unknown }>;

/**
 * Asks the app, and holds the answer to what the document says of it: the
 * status must be one the operation documents, and a body must be valid by the
 * schema documented for that status. `template` is the path as the document
 * spells it (`/orders/{orderKey}`).
 */
const asked = async (
  ask: Ask,
  method: string,
  path: string,
  template: string,
  body?: unknown,
): Promise<Answered> => {
  const response = await ask(path, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
  });
  const text = await response.text();
  const answer = text === "" ? undefined : (JSON.parse(text) as unknown);
  const documented = operationAt(template, method.toLowerCase())?.responses[
    String(response.status)
  ];

  expect(documented, `${method} ${template} answered ${response.status}`).toBeDefined();

  if (documented?.content === undefined) {
    // Documented as having nothing to say, so it must say nothing.
    expect(text).toBe("");
  } else {
    const valid = ajv.compile({
      $ref: pointerTo(
        "paths",
        template,
        method.toLowerCase(),
        "responses",
        String(response.status),
        "content",
        "application/json",
        "schema",
      ),
    });

    expect(valid(answer), JSON.stringify(valid.errors)).toBe(true);
  }

  return { status: response.status, body: answer };
};

const app = (): Promise<Ask> =>
  listening(createApp(memoryRepositories({ tickets: managed }), INFO));

const validOrder = {
  customer: { name: "Ada Lovelace", email: "ada@example.com" },
  currency: "GBP",
  placedAt: "2026-11-27T10:00:00.000Z",
  express: false,
  lines: [{ sku: "ABC-1", quantity: 2 }],
};

const validProduct = { sku: "ABC-1", name: "Widget", price: 9.5, status: "live", tags: ["new"] };

/** A body made larger than the handlers read one to: valid JSON, and too much of it. */
const tooLarge = (body: object): string =>
  JSON.stringify({ ...body, metadata: { padding: "x".repeat(MAX_BODY_BYTES) } });

const NOWHERE = "00000000-0000-4000-8000-000000000000";

type Schema = Readonly<Record<string, unknown>>;

const schemas = document.components.schemas as Readonly<Record<string, Schema>>;

/** Every reference anywhere in a value: the text under each `$ref`. */
const referencesIn = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.flatMap(referencesIn)
    : typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([key, held]: [string, unknown]) =>
          key === "$ref" && typeof held === "string" ? [held] : referencesIn(held),
        )
      : [];

/** What a reference leads to in the document, or `undefined` when it leads nowhere. */
const leadsTo = (reference: string): unknown =>
  reference
    .replace(/^#\/?/, "")
    .split("/")
    .filter((part) => part !== "")
    .map((part) => decodeURIComponent(part).replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce<unknown>(
      (at, part) =>
        typeof at === "object" && at !== null
          ? (at as Readonly<Record<string, unknown>>)[part]
          : undefined,
      document,
    );

describe("the document", () => {
  it("is a valid OpenAPI 3.1 document, by the specification's own schema", async () => {
    const validator = new Validator();
    const result = await validator.validate(structuredClone(document));

    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
    expect(validator.version).toBe("3.1");
  });

  it("describes every route the app serves, and no other", () => {
    expect(Object.keys(document.paths).sort()).toEqual(
      resources.flatMap((resource) => [`/${resource}`, one(resource)]).sort(),
    );
    // A path's template and its parameter are one name said twice. Said
    // differently, the document describes a parameter the path does not have.
    expect(
      resources.map(
        (resource) =>
          (
            document.paths[one(resource)] as Readonly<{
              parameters: readonly Readonly<{ name: string; in: string }>[];
            }>
          ).parameters,
      ),
    ).toEqual(
      resources.map((resource) => [
        expect.objectContaining({ name: KEYS[resource], in: "path", required: true }),
      ]),
    );
    expect(
      resources.map((resource) => [
        Object.keys(document.paths[`/${resource}`] as object).sort(),
        Object.keys(document.paths[one(resource)] as object).sort(),
      ]),
    ).toEqual(
      resources.map(() => [
        ["get", "post"],
        ["delete", "get", "parameters", "patch", "put"],
      ]),
    );
  });

  it("names every operation once, which is what a client generator keys on", () => {
    const ids = Object.values(document.paths).flatMap((item) =>
      Object.values(item as Readonly<Record<string, Readonly<{ operationId?: string }>>>).flatMap(
        (operation) => (operation.operationId === undefined ? [] : [operation.operationId]),
      ),
    );

    // Six for each resource the app mounts: an update is a replace and a revise.
    expect(ids).toHaveLength(resources.length * 6);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining(["listOrders", "createOrder", "replaceBook", "reviseBook"]),
    );
  });

  it("is served by the app, under the name the app was given", async () => {
    const response = await (await app())("/openapi.json");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(JSON.parse(JSON.stringify(document)));
    expect(document.info).toEqual(INFO);
  });
});

describe("the orders the document offers are the orders the server goes by", () => {
  type Parameter = Readonly<{ name: string; schema: Readonly<{ enum?: readonly string[] }> }>;

  const offered = (template: string): readonly string[] =>
    (
      operationAt(template, "get") as Readonly<{ parameters?: readonly Parameter[] }> | undefined
    )?.parameters?.find((parameter) => parameter.name === "sort")?.schema.enum ?? [];

  it("every one of them is answered, for a resource of each kind of key", async () => {
    const ask = await app();

    await ["/orders", "/products", "/books", "/meetings", "/tags"].reduce<Promise<void>>(
      async (previous, template) => {
        await previous;

        const names = offered(template);

        // Not vacuous: each of these lists has at least its key to go by,
        // and it is offered both ways.
        expect(names.length).toBeGreaterThanOrEqual(2);
        expect(names.filter((name) => name.startsWith("-"))).toHaveLength(names.length / 2);

        await names.reduce<Promise<void>>(async (earlier, name) => {
          await earlier;
          expect(
            (await asked(ask, "GET", `${template}?sort=${encodeURIComponent(name)}`, template))
              .status,
            `${template}?sort=${name}`,
          ).toBe(200);
        }, Promise.resolve());
      },
      Promise.resolve(),
    );
  });

  it("and one it does not offer is refused", async () => {
    const ask = await app();
    const refused = await asked(ask, "GET", "/products?sort=tags", "/products");

    expect(offered("/products")).not.toContain("tags");
    expect(refused.status).toBe(422);
  });
});

describe("the ranges the document offers are the ranges the server reads", () => {
  type Parameter = Readonly<{
    name: string;
    description?: string;
    schema: Readonly<{ type?: string; format?: string }>;
  }>;

  /** The ends of ranges a list is documented to take: every parameter with a suffix of one. */
  const ends = (template: string): readonly Parameter[] =>
    (
      operationAt(template, "get") as Readonly<{ parameters?: readonly Parameter[] }> | undefined
    )?.parameters?.filter(({ name }) => name.endsWith(".from") || name.endsWith(".to")) ?? [];

  /**
   * A value of each schema an end is documented with, and one that is not of
   * it. Written out here, and not taken from the generator, so that a kind of
   * end the document describes some fifth way has no value to be asked with.
   */
  const VALUES: Readonly<Record<string, Readonly<{ fits: string; fails: string }>>> = {
    integer: { fits: "3", fails: "3.5" },
    number: { fits: "3.5", fails: "three" },
    "string date": { fits: "2026-02-28", fails: "2026-02-30" },
    "string date-time": { fits: "2026-02-28T09:30:00Z", fails: "2026-02-28" },
  };

  const described = ({ schema }: Parameter): string =>
    [schema.type, schema.format].filter((part) => part !== undefined).join(" ");

  it("every one of them is read, and a value its schema does not allow is refused", async () => {
    const ask = await app();

    await ["/orders", "/products", "/books", "/meetings", "/seats"].reduce<Promise<void>>(
      async (previous, template) => {
        await previous;

        const offered = ends(template);

        // Not vacuous: each of these lists has a number or a date in it, and
        // a range has two ends.
        expect(offered.length, template).toBeGreaterThanOrEqual(2);
        expect(offered.filter(({ name }) => name.endsWith(".from"))).toHaveLength(
          offered.length / 2,
        );

        await offered.reduce<Promise<void>>(async (earlier, parameter) => {
          await earlier;

          const values = VALUES[described(parameter)];
          const path = (value: string): string =>
            `${template}?${encodeURIComponent(parameter.name)}=${encodeURIComponent(value)}`;

          expect(values, `${template} ${parameter.name}`).toBeDefined();
          expect(parameter.description, parameter.name).toContain("this value included");
          expect(
            (await asked(ask, "GET", path(values?.fits ?? ""), template)).status,
            path(values?.fits ?? ""),
          ).toBe(200);
          expect(
            (await asked(ask, "GET", path(values?.fails ?? ""), template)).status,
            path(values?.fails ?? ""),
          ).toBe(422);
        }, Promise.resolve());
      },
      Promise.resolve(),
    );
  });

  it("describes each kind of field its own way", () => {
    const schemaOf = (name: string): unknown =>
      ends("/products").find((parameter) => parameter.name === name)?.schema;

    expect(ends("/products").map(({ name }) => name)).toEqual([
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
    ]);
    expect(schemaOf("price.from")).toEqual({ type: "number" });
    expect(schemaOf("stock.to")).toEqual({ type: "integer" });
    expect(schemaOf("releasedOn.from")).toEqual({ type: "string", format: "date" });
    expect(schemaOf("updatedAt.to")).toEqual({ type: "string", format: "date-time" });
  });

  it("and one it does not offer is refused", async () => {
    const ask = await app();

    expect(ends("/products").map(({ name }) => name)).not.toContain("name.from");
    expect((await asked(ask, "GET", "/products?name.from=A", "/products")).status).toBe(422);
    // A list with nothing in it a range is of offers none.
    expect(ends("/tags")).toEqual([]);
    expect((await asked(ask, "GET", "/tags?slug.from=A", "/tags")).status).toBe(422);
  });
});

describe("the text a list can be asked to contain is what the server reads", () => {
  type Parameter = Readonly<{
    name: string;
    description?: string;
    schema: Readonly<{ type?: string; maxLength?: number }>;
  }>;

  const searches = (template: string): readonly Parameter[] =>
    (
      operationAt(template, "get") as Readonly<{ parameters?: readonly Parameter[] }> | undefined
    )?.parameters?.filter(({ name }) => name.endsWith(".contains")) ?? [];

  it("offers one for each field of text, says the rule, and each is read", async () => {
    const ask = await app();

    expect(searches("/products").map(({ name }) => name)).toEqual([
      "sku.contains",
      "name.contains",
    ]);
    // A uuid has none: `devices` is keyed by one and has a name.
    expect(searches("/devices").map(({ name }) => name)).toEqual(["name.contains"]);

    await ["/orders", "/products", "/meetings", "/tickets", "/tags"].reduce<Promise<void>>(
      async (previous, template) => {
        await previous;

        const offered = searches(template);

        expect(offered.length, template).toBeGreaterThan(0);
        await offered.reduce<Promise<void>>(async (earlier, parameter) => {
          await earlier;

          const path = (value: string): string =>
            `${template}?${encodeURIComponent(parameter.name)}=${encodeURIComponent(value)}`;

          expect(parameter.schema).toEqual({ type: "string", maxLength: 200 });
          expect(parameter.description, parameter.name).toContain("A to Z match in either case");
          expect((await asked(ask, "GET", path("a"), template)).status, path("a")).toBe(200);
          expect((await asked(ask, "GET", path("a".repeat(201)), template)).status).toBe(422);
        }, Promise.resolve());
      },
      Promise.resolve(),
    );
  });

  it("and one it does not offer is refused", async () => {
    const ask = await app();

    expect(searches("/products").map(({ name }) => name)).not.toContain("status.contains");
    expect((await asked(ask, "GET", "/products?status.contains=l", "/products")).status).toBe(422);
    expect((await asked(ask, "GET", "/devices?id.contains=a", "/devices")).status).toBe(422);
  });
});

describe("what the document says is what the server answers", () => {
  it("for every answer an order's routes can give", async () => {
    const ask = await app();
    const created = await asked(ask, "POST", "/orders", "/orders", validOrder);
    const id = (created.body as Readonly<{ id: string }>).id;

    // The record carries a key the schema never mentioned. The document says
    // so, or the 201 above would have failed on a property it did not allow.
    expect(created.status).toBe(201);
    expect((await asked(ask, "GET", `/orders/${id}`, one("orders"))).status).toBe(200);
    expect((await asked(ask, "GET", "/orders?limit=1", "/orders")).status).toBe(200);
    expect((await asked(ask, "GET", "/orders?sort=-placedAt", "/orders")).status).toBe(200);
    // An order the list cannot be put in is refused, and the document says how.
    expect((await asked(ask, "GET", "/orders?sort=lines", "/orders")).status).toBe(422);
    expect((await asked(ask, "PUT", `/orders/${id}`, one("orders"), validOrder)).status).toBe(200);
    expect(
      (await asked(ask, "POST", "/orders", "/orders", { ...validOrder, lines: [] })).status,
    ).toBe(422);
    expect((await asked(ask, "POST", "/orders", "/orders", "{ not json")).status).toBe(400);
    // Over the size the handlers read a body to. The document has to say so:
    // an answer it does not list is one a client was never told to expect.
    expect((await asked(ask, "POST", "/orders", "/orders", tooLarge(validOrder))).status).toBe(413);
    expect(
      (await asked(ask, "PUT", `/orders/${id}`, one("orders"), tooLarge(validOrder))).status,
    ).toBe(413);
    expect((await asked(ask, "GET", `/orders/${NOWHERE}`, one("orders"))).status).toBe(404);
    expect((await asked(ask, "PUT", `/orders/${NOWHERE}`, one("orders"), validOrder)).status).toBe(
      404,
    );
    expect((await asked(ask, "DELETE", `/orders/${id}`, one("orders"))).status).toBe(204);
    expect((await asked(ask, "DELETE", `/orders/${id}`, one("orders"))).status).toBe(404);
  });

  it("for a key the client mints, where a create can find it taken", async () => {
    const ask = await app();

    expect((await asked(ask, "POST", "/products", "/products", validProduct)).status).toBe(201);
    expect((await asked(ask, "POST", "/products", "/products", validProduct)).status).toBe(409);
    expect((await asked(ask, "GET", "/products/ABC-1", one("products"))).status).toBe(200);
  });

  it("with a check that can fail: a body the document does not describe is refused by it", () => {
    const created = ajv.compile({
      $ref: pointerTo(
        "paths",
        "/orders",
        "post",
        "responses",
        "201",
        "content",
        "application/json",
        "schema",
      ),
    });

    // Otherwise every case above could pass against a schema that allows anything.
    expect(created({})).toBe(false);
    expect(created({ ...validOrder, id: NOWHERE, unknownField: true })).toBe(false);
    expect(created({ ...validOrder, id: NOWHERE })).toBe(true);
  });

  it("says a conflict can happen only where it can", () => {
    // An order's key is minted by the server, so no create can collide.
    expect(Object.keys(operationAt("/orders", "post")?.responses ?? {})).not.toContain("409");
    expect(Object.keys(operationAt("/products", "post")?.responses ?? {})).toContain("409");
  });

  it("for a key the storage numbers, and for fields only the server writes", async () => {
    const ask = await app();
    const book = await asked(ask, "POST", "/books", "/books", {
      title: "Dune",
      isbn: "9780441172719",
    });
    const ticket = await asked(ask, "POST", "/tickets", "/tickets", {
      subject: "Login loops",
      priority: "urgent",
      email: "sam@example.com",
    });

    expect(book.status).toBe(201);
    expect((await asked(ask, "GET", "/books/1", one("books"))).status).toBe(200);
    expect((await asked(ask, "GET", "/books/abc", one("books"))).status).toBe(404);
    // A ticket's status and opening time are the server's: required of what it
    // answers with, and absent from what it accepts.
    expect(ticket.status).toBe(201);
    expect(
      Object.keys(
        (document.components.schemas["TicketInput"] as Readonly<{ properties: object }>).properties,
      ),
    ).toEqual(["subject", "body", "priority", "email"]);
  });

  it("for fields the validator fills in, which the document requires of every answer", async () => {
    const ask = await app();
    const schemas = document.components.schemas as Readonly<
      Record<string, Readonly<{ required?: readonly string[] }>>
    >;
    // Left out of this body: `online`, `room` and the server's own `status`.
    const meeting = await asked(ask, "POST", "/meetings", "/meetings", {
      title: "Standup",
      startsAt: "2026-11-27T22:30:00Z",
    });
    const id = (meeting.body as Readonly<{ id: string }>).id;

    // The document is the validator's output side, where a default makes a
    // field required. So an answer without them is not one the document
    // describes, and `asked` would have failed it: a repository that left
    // `status` or `room` out was contradicting its own API's description.
    expect(schemas["Meeting"]?.required).toEqual(
      expect.arrayContaining(["online", "room", "status", "createdAt", "updatedAt"]),
    );
    expect(schemas["MeetingInput"]?.required).toEqual(["title", "startsAt"]);
    expect(meeting.status).toBe(201);
    expect(meeting.body).toMatchObject({ online: false, room: null, status: "scheduled" });
    expect((await asked(ask, "GET", `/meetings/${id}`, one("meetings"))).status).toBe(200);
    expect((await asked(ask, "GET", "/meetings", "/meetings")).status).toBe(200);
    expect(
      (
        await asked(ask, "PUT", `/meetings/${id}`, one("meetings"), {
          title: "Retro",
          startsAt: "2026-11-28T09:00:00Z",
        })
      ).status,
    ).toBe(200);
  });
});

// A validator's schema is written to stand alone, and refers from its own
// root: `#` for a schema that contains itself, `#/$defs/Address` for a part it
// names. In this document that root is somewhere else. Both resources below
// used to make the document wrong in a way the checks above could not see,
// because no golden schema referred to anything: a category's children were
// "the whole document", which anything satisfies, and a customer's addresses
// led nowhere, which made the document invalid.
describe("what the document says of a schema that refers to itself, or to parts it names", () => {
  const tree = {
    name: "Tools",
    children: [
      { name: "Hand tools", children: [{ name: "Hammers", children: [] }] },
      { name: "Power tools", children: [] },
    ],
  };
  const customer = {
    name: "Ada Lovelace",
    billing: { street: "12 St James's Square", city: "London" },
  };

  it("has no reference that leads nowhere, or back to the document itself", () => {
    const references = [...new Set(referencesIn(document))];

    expect(references.filter((reference) => leadsTo(reference) === undefined)).toEqual([]);
    expect(references.filter((reference) => leadsTo(reference) === document)).toEqual([]);
    // And the ones in question are there to be checked: a tree's children,
    // and a part two fields share, each addressed from where its schema is.
    expect(references).toEqual(
      expect.arrayContaining([
        "#/components/schemas/CategoryWithoutKey",
        "#/components/schemas/CategoryInput",
        "#/components/schemas/CustomerWithoutKey/$defs/Address",
        "#/components/schemas/CustomerInput/$defs/Address",
      ]),
    );
  });

  it("for a tree, whose children are what the validator accepts: categories without a key", async () => {
    const ask = await app();
    const created = await asked(ask, "POST", "/categories", "/categories", tree);
    const id = (created.body as Readonly<{ id: string }>).id;
    const record = ajv.compile({ $ref: pointerTo("components", "schemas", "Category") });

    // The server adds a key to the record, and to nothing nested in it.
    expect(created.status).toBe(201);
    expect(created.body).toEqual({ ...tree, id });
    expect((await asked(ask, "GET", `/categories/${id}`, one("categories"))).status).toBe(200);
    expect((await asked(ask, "GET", "/categories", "/categories")).status).toBe(200);
    expect(
      (
        await asked(ask, "PUT", `/categories/${id}`, one("categories"), {
          name: "Tools",
          children: [],
        })
      ).status,
    ).toBe(200);
    // The document says the same, and says it of every level. Had a child's
    // schema been the record's, with its key, the 201 above would have failed:
    // no child carries one. Had it been `#`, the last two would pass.
    expect(record({ ...tree, id })).toBe(true);
    expect(record(tree)).toBe(false);
    expect(record({ ...tree, id, children: [{ id, name: "Keyed", children: [] }] })).toBe(false);
    expect(record({ ...tree, id, children: [42, { bogus: true }] })).toBe(false);
  });

  it("for a schema that is itself named: the key is added to the object, not beside a reference", async () => {
    const ask = await app();
    const created = await asked(ask, "POST", "/customers", "/customers", customer);
    const id = (created.body as Readonly<{ id: string }>).id;

    expect(created.status).toBe(201);
    expect(created.body).toEqual({ ...customer, id });
    expect((await asked(ask, "GET", `/customers/${id}`, one("customers"))).status).toBe(200);
    // Zod writes a named schema as a reference to its name and nothing more.
    // No schema in the document is left as that: the OpenAPI validator above,
    // like much else that reads such a document, puts a reference's target in
    // the reference's place, and the `$defs` beside it are then gone.
    expect(Object.keys(schemas).filter((name) => "$ref" in (schemas[name] ?? {}))).toEqual([]);
    expect(Object.keys(schemas["CustomerWithoutKey"]?.["$defs"] ?? {})).toEqual([
      "Customer",
      "Address",
    ]);
    // The record is the object the reference led to, with the key among its
    // properties: beside the reference, the key would be a property the
    // referenced object does not allow, and no record could be valid. Its
    // parts are where its references say they are, and are not repeated.
    expect(schemas["Customer"]).not.toHaveProperty("$defs");
    expect(schemas["Customer"]).toMatchObject({
      type: "object",
      required: ["id", "name", "billing"],
      additionalProperties: false,
      properties: {
        id: { type: "string", format: "uuid" },
        billing: { $ref: "#/components/schemas/CustomerWithoutKey/$defs/Address" },
        shipping: { $ref: "#/components/schemas/CustomerWithoutKey/$defs/Address" },
      },
    });
  });

  it.each([
    ["categories", "CategoryInput", "a tree", tree],
    [
      "categories",
      "CategoryInput",
      "a tree with a child that is not a category",
      {
        name: "Tools",
        children: [42, { bogus: true }],
      },
    ],
    [
      "categories",
      "CategoryInput",
      "a tree with a nameless grandchild",
      {
        name: "Tools",
        children: [{ name: "Hand tools", children: [{ name: "", children: [] }] }],
      },
    ],
    ["customers", "CustomerInput", "a customer", customer],
    [
      "customers",
      "CustomerInput",
      "a customer with a second address",
      {
        ...customer,
        shipping: { street: "1 Dorset Street", city: "London" },
      },
    ],
    [
      "customers",
      "CustomerInput",
      "a customer whose address has no city",
      {
        ...customer,
        billing: { street: "12 St James's Square" },
      },
    ],
    [
      "customers",
      "CustomerInput",
      "a customer whose second address is not one",
      {
        ...customer,
        shipping: "the same",
      },
    ],
  ])("accepts on /%s what %s says it accepts: %s", async (resource, schema, _what, body) => {
    const ask = await app();
    const accepts = ajv.compile({ $ref: pointerTo("components", "schemas", schema) });
    const answered = await asked(ask, "POST", `/${resource}`, `/${resource}`, body);

    // The reviewer's case is the second: the document allowed a child of 42,
    // and the server answered 422.
    expect(answered.status === 201).toBe(accepts(body));
  });
});

describe("what the document says a body is, is what the server accepts", () => {
  const accepts = ajv.compile({ $ref: pointerTo("components", "schemas", "OrderInput") });

  it.each([
    ["a complete order", validOrder],
    ["an order with no lines", { ...validOrder, lines: [] }],
    ["an order in a currency it does not take", { ...validOrder, currency: "JPY" }],
    ["an order with a malformed line", { ...validOrder, lines: [{ sku: "ab", quantity: 0 }] }],
    ["an order with a field left out", { ...validOrder, customer: { name: "Ada" } }],
  ])("for %s", async (_what, body) => {
    const ask = await app();
    const answered = await asked(ask, "POST", "/orders", "/orders", body);

    // The validator the routes run and the schema in the document are the same
    // rules said twice, by the same source. They must not be able to disagree.
    expect(answered.status === 201).toBe(accepts(body));
  });
});
