import { describe, expect, it } from "vitest";

import { routesOf } from "./routes.js";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ content: { "application/json": { schema } } });
const listed = { type: "array", items: ref("Contact") };
const contact = { type: "object", properties: { id: { type: "string" } } };
const query = (name: string, schema: unknown = {}, required = false) => ({
  name,
  in: "query",
  required,
  schema,
});
const api = (paths: unknown) => ({
  openapi: "3.1.0",
  paths,
  components: { schemas: { Contact: contact } },
});
const routes = (paths: unknown) => routesOf(api(paths), ref("Contact"));
const found = (paths: unknown) => {
  const read = routes(paths);

  return read.kind === "found" ? read : undefined;
};
const one = { responses: { "200": json(ref("Contact")) } };

describe("the operations a document has for a schema", () => {
  it("are told by what they answer with, whatever the path is called", () => {
    expect(
      routes({
        "/contacts": { get: { responses: { "200": json({ type: "string" }) } } },
        "/people": {
          get: {
            parameters: [query("page"), query("per_page"), query("status")],
            responses: {
              "200": json({
                type: "object",
                properties: { data: listed, total_count: { type: "integer" } },
              }),
            },
          },
          post: { responses: { "201": json({ properties: { data: ref("Contact") } }) } },
        },
        "/people/{personId}": { get: one, patch: one, delete: { responses: { "204": {} } } },
      }),
    ).toEqual({
      kind: "found",
      routes: {
        collection: "/people",
        list: {
          statuses: [200],
          items: "data",
          total: "total_count",
          paging: { kind: "page", page: "page", size: "per_page", first: 1 },
          parameters: ["status"],
        },
        create: { statuses: [201], record: "data" },
        read: { statuses: [200], record: undefined },
        update: { statuses: [200], record: undefined, method: "PATCH" },
        delete: { statuses: [204] },
      },
      passedOver: [],
    });
  });

  it.each([
    ["nothing", [], { kind: "whole" }],
    ["a size alone", [query("limit")], { kind: "whole" }],
    [
      "an offset, so many at most",
      [query("limit", { maximum: 50 }), query("offset")],
      { kind: "offset", limit: "limit", offset: "offset", most: 50 },
    ],
    [
      "an offset",
      [query("limit"), query("skip")],
      { kind: "offset", limit: "limit", offset: "skip" },
    ],
    [
      "pages counted from nought",
      [query("pageSize"), query("page", { minimum: 0 })],
      { kind: "page", page: "page", size: "pageSize", first: 0 },
    ],
  ])("page a list by %s", (_, parameters, paging) => {
    expect(
      found({ "/contacts": { get: { parameters, responses: { "200": json(listed) } } } })?.routes
        .list?.paging,
    ).toEqual(paging);
  });

  it.each([
    // A filter of what is listed, by its values.
    [
      "a size that is one of some words",
      [query("size", { type: "string", enum: ["S", "M"] }), query("page", { type: "integer" })],
    ],
    // A mark to go on from, as some APIs hand one out.
    [
      "a page that is text",
      [query("size", { type: "integer" }), query("page", { type: "string" })],
    ],
    ["an offset that is text", [query("limit"), query("offset", { type: "string" })]],
    [
      "a size that lists its values and says no type",
      [query("limit", { enum: ["few", "all"] }), query("offset")],
    ],
  ])("do not page a list by %s", (_, parameters) => {
    expect(
      found({ "/contacts": { get: { parameters, responses: { "200": json(listed) } } } })?.routes
        .list?.paging,
    ).toEqual({ kind: "whole" });
  });

  it("page by a number that may also be nothing, and by Swagger 2's type on the parameter", () => {
    expect(
      found({
        "/contacts": {
          get: {
            parameters: [
              query("limit", { type: ["integer", "null"] }),
              { name: "offset", in: "query", type: "number" },
            ],
            responses: { "200": json(listed) },
          },
        },
      })?.routes.list?.paging,
    ).toEqual({ kind: "offset", limit: "limit", offset: "offset" });
  });

  it("pass over a write whose body is not sent as JSON", () => {
    const form = { schema: { type: "object", required: ["secret_token"] } };
    const read = (post: unknown) => {
      const outcome = routes({ "/contacts": { post }, "/contacts/{id}": { get: one } });

      return outcome.kind === "found" ? [outcome.routes.create, outcome.passedOver] : outcome;
    };

    // No schema was found for it (the one looked for is the JSON one), so
    // nothing it required was missed, and a client was written that sent
    // JSON to it.
    expect(
      read({ ...one, requestBody: { content: { "application/x-www-form-urlencoded": form } } }),
    ).toEqual([
      undefined,
      [
        "POST /contacts takes its body as application/x-www-form-urlencoded and not as JSON, which is all a generated client sends",
      ],
    ]);
    // Swagger 2: a form's fields are parameters.
    expect(read({ ...one, parameters: [{ name: "file", in: "formData", type: "file" }] })).toEqual([
      undefined,
      [
        "POST /contacts takes its body as a form and not as JSON, which is all a generated client sends",
      ],
    ]);
    expect(
      read({
        ...one,
        consumes: ["application/xml"],
        parameters: [{ name: "body", in: "body", schema: ref("Contact") }],
      }),
    ).toEqual([
      undefined,
      [
        "POST /contacts takes its body as application/xml and not as JSON, which is all a generated client sends",
      ],
    ]);
    // JSON among what it takes is JSON, and a body nobody describes is sent as it was.
    expect(
      read({
        ...one,
        requestBody: {
          content: { "multipart/form-data": form, "application/json": { schema: ref("Contact") } },
        },
      }),
    ).toMatchObject([{ statuses: [200] }, []]);
    expect(read(one)).toMatchObject([{ statuses: [200] }, []]);
  });

  it("are the ones beside a record's own path, over a search that lists the same", () => {
    const get = { responses: { "200": json(listed) } };

    expect(
      found({ "/find": { get }, "/contacts/": { get }, "/contacts/{id}": { get: one } })?.routes
        .collection,
    ).toBe("/contacts");
  });

  it("are left out with a reason where they cannot be asked as documented", () => {
    const read = found({
      "/contacts": {
        get: { parameters: [query("tenant", {}, true)], responses: { "200": json(listed) } },
        post: { responses: { "202": {} } },
      },
      "/contacts/{id}": { get: one },
    });

    expect(Object.keys(read?.routes ?? {})).toEqual(["collection", "read"]);
    expect(read?.passedOver).toEqual([
      "GET /contacts cannot be asked without tenant",
      "POST /contacts does not answer with the record",
    ]);
  });

  it("say which of the record's fields are sent, through the parts a body is made of", () => {
    const person = { type: "object", properties: { id: {}, email: {}, createdAt: {} } };
    const body = (schema: unknown) => ({ ...one, requestBody: json(schema) });
    const read = (required: readonly string[]) =>
      routesOf(
        {
          paths: {
            "/contacts": {
              post: body({
                allOf: [{ properties: { email: {} } }, { properties: { secret: {} }, required }],
              }),
            },
            "/contacts/{id}": { get: one },
          },
          components: { schemas: { Contact: person } },
        },
        person,
      );
    const open = read([]);
    const shut = read(["secret"]);

    expect(open.kind === "found" ? open.routes.accepts : open).toEqual(["email"]);
    // Nothing in the record could fill it, so the form could only be refused.
    expect(shut.kind === "found" ? [shut.routes.create, shut.passedOver] : shut).toEqual([
      undefined,
      ["POST /contacts has to be sent secret, which the record does not have"],
    ]);
  });

  it("prefer a PUT, since a form sends every field", () => {
    expect(
      found({ "/contacts/{id}": { get: one, put: one, patch: one } })?.routes.update?.method,
    ).toBe("PUT");
  });

  it("are read through references, and out of Swagger 2", () => {
    const document = {
      swagger: "2.0",
      paths: {
        "/contacts": {
          parameters: [{ $ref: "#/parameters/Skip" }],
          get: {
            parameters: [{ name: "limit", in: "query", type: "integer" }],
            responses: { "200": { $ref: "#/responses/Contacts" } },
          },
        },
      },
      parameters: { Skip: { name: "skip", in: "query", type: "integer" } },
      responses: {
        Contacts: { schema: { type: "array", items: { $ref: "#/definitions/Contact" } } },
      },
      definitions: { Contact: contact },
    };
    const read = routesOf(document, contact);

    expect(read.kind === "found" ? read.routes.list : read).toEqual({
      statuses: [200],
      items: undefined,
      paging: { kind: "offset", limit: "limit", offset: "skip" },
      parameters: [],
    });
  });

  it.each([
    ["no paths", undefined, "describes no paths"],
    ["none that answer with it", { "/health": { get: { responses: {} } } }, "No path"],
    [
      "only ones under another record",
      { "/teams/{team}/contacts": { get: { responses: { "200": json(listed) } } } },
      "under another record (/teams/{team}/contacts)",
    ],
    [
      "only ones whose path would be code where it is written",
      { "/a`+alert(1)+`": { get: { responses: { "200": json(listed) } } } },
      "not a path that can be written into code",
    ],
    [
      "only ones whose path would end a comment",
      { "/a*/alert(1)": { get: { responses: { "200": json(listed) } } } },
      "not a path that can be written into code",
    ],
    // Every character of these is one an address is made of. A client puts
    // the API's address in front, and `/api/../admin` is asked for as `/admin`.
    [
      "only ones that climb out of where the API is mounted",
      { "/../admin/secrets": { get: { responses: { "200": json(listed) } } } },
      'It is only found at /../admin/secrets, which leaves where the API is mounted: a segment of it is "." or "..".',
    ],
    [
      "only ones that climb part of the way down",
      { "/contacts/../../admin": { get: { responses: { "200": json(listed) } } } },
      "which leaves where the API is mounted",
    ],
    [
      "only ones that climb with the dot spelt as a URL may spell it",
      { "/.%2E/admin": { get: { responses: { "200": json(listed) } } } },
      "which leaves where the API is mounted",
    ],
    [
      "only ones with a segment that is the directory it is in",
      { "/./contacts": { get: { responses: { "200": json(listed) } } } },
      "which leaves where the API is mounted",
    ],
    [
      "only records under such a path",
      { "/../admin/{id}": { get: { responses: { "200": json(contact) } } } },
      "which leaves where the API is mounted",
    ],
  ])("are none, where there are %s", (_, paths, message) => {
    const read = routes(paths);

    expect(read.kind === "none" ? read.message : read.kind).toContain(message);
  });

  it("take a dot in a segment for what it is: part of a name", () => {
    // `..` alone is the one that climbs. A version, a file's extension and a
    // name that begins with dots are segments like any other.
    const read = routes({
      "/v1.2/..contacts/contacts.json": { get: { responses: { "200": json(listed) } } },
    });

    expect(read.kind === "found" ? read.routes.collection : read).toBe(
      "/v1.2/..contacts/contacts.json",
    );
  });

  it("do not follow a reference round in a circle", () => {
    const circle = { $ref: "#/components/schemas/Loop" };

    expect(
      routesOf(
        {
          // An answer with no body is nothing too, and nothing is not the record.
          paths: { "/a": { post: { responses: { "204": {} } } } },
          components: { schemas: { Loop: circle } },
        },
        circle,
      ).kind,
    ).toBe("none");
  });
});
