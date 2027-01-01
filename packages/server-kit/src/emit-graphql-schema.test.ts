import type { Diagnostic, FieldNode, FieldShape } from "@formationjs/core";
import type { Operation, Resource, ResourceOptions } from "@formationjs/resource";
import { GRAPH_NAMES, resourceFromForm, targetFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { GraphSchema } from "./emit-graphql-schema.js";
import {
  graphFederationText,
  graphSchemaOf,
  graphSchemaText,
  graphString,
  isGraphName,
} from "./emit-graphql-schema.js";

// What the schema says of resources built by hand, one rule at a time. That
// the text is GraphQL at all, and that it accounts for every field whatever a
// schema holds, is asked of schemas made at random (`laws/surfaces.test.ts`).
// The schemas of two example projects are written out whole where the files
// are read (`packages/cli/src/graphql-schema.test.ts`).

type Extra = Partial<
  Pick<FieldNode, "optional" | "nullable" | "readOnly" | "description" | "references" | "caller">
>;

const field = (name: string, shape: FieldShape, extra: Extra = {}): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

/** A field inside a nested value: its path is the whole way to it. */
const within = (path: readonly string[], shape: FieldShape, extra: Extra = {}): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const whole: FieldShape = { kind: "number", integer: true };
const truth: FieldShape = { kind: "boolean" };
const choice = (...values: readonly (string | number)[]): FieldShape => ({
  kind: "enum",
  options: values.map((value) => ({ value, label: String(value) })),
});
const group = (...fields: readonly FieldNode[]): FieldShape => ({ kind: "object", fields });
const listOf = (of: FieldShape): FieldShape => ({ kind: "array", of });

type Stated = Readonly<{ name: string; fields: readonly FieldNode[]; options?: ResourceOptions }>;

/**
 * What a resource is held to where a case says nothing of it: reads. What a
 * write adds to a schema is asked of the resources that name their writes.
 */
const READS: ResourceOptions = { operations: ["list", "read"] };

/** Several schemas as the resources of one project, each told of the others as a project tells it. */
const resourcesOf = (...stated: readonly Stated[]): readonly Resource[] => {
  const forms = stated.map(({ name, fields, options }) => ({
    form: { name, fields, diagnostics: [] },
    options: { ...READS, ...options },
  }));
  const others = forms.flatMap(({ form, options }) => targetFromForm(form, options));

  return forms.map(({ form, options }) => {
    const outcome = resourceFromForm(form, { ...options, others });

    if (outcome.kind === "failed") {
      throw new Error(`${form.name} did not derive: ${JSON.stringify(outcome.diagnostics)}`);
    }
    return outcome.value;
  });
};

const order = (fields: readonly FieldNode[], options: ResourceOptions = {}): readonly Resource[] =>
  resourcesOf({ name: "Order", fields, options });

type Written = Readonly<{ schema: GraphSchema; text: string; said: readonly Diagnostic[] }>;

const written = (resources: readonly Resource[]): Written => {
  const outcome = graphSchemaOf(resources);

  if (outcome.kind === "failed") {
    throw new Error(`no schema: ${JSON.stringify(outcome.diagnostics)}`);
  }
  return {
    schema: outcome.value,
    text: graphSchemaText(outcome.value),
    said: outcome.diagnostics,
  };
};

/** One definition of a document, by the line it opens with: `type Order`, `enum OrderStatus`. */
const definition = (document: string, opening: string): string | undefined =>
  document
    .split("\n\n")
    .map((block) => block.trimEnd())
    .find((block) => block.split("\n").some((line) => line.startsWith(`${opening} `)));

/** What was said, as the code of each and the path it is about. */
const codes = (said: readonly Diagnostic[]): readonly (readonly [string, string])[] =>
  said.map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join(".")] as const);

const refusal = (resources: readonly Resource[]): readonly Diagnostic[] => {
  const outcome = graphSchemaOf(resources);

  return outcome.kind === "failed" ? outcome.diagnostics : [];
};

describe("a thread and its messages, written out", () => {
  const resources = resourcesOf(
    {
      name: "Thread",
      fields: [
        field("subject", text, { description: "What it is about." }),
        field("members", listOf(text)),
      ],
    },
    {
      name: "Message",
      fields: [
        field("threadId", uuid, { references: { resource: "Thread" } }),
        field("body", text),
        field(
          "createdAt",
          { kind: "date", time: true, encoding: "iso-string" },
          { readOnly: true },
        ),
      ],
      options: { operations: ["list", "create"] },
    },
  );

  it("is the whole document", () => {
    const { text: document, said } = written(resources);

    expect(said).toEqual([]);
    expect(document).toBe(`"A point in time, as the text the routes send: 2026-12-24T09:30:00.000Z."
scalar DateTime

type Thread {
  id: ID!
  "What it is about."
  subject: String!
  members: [String!]!
}

"A page of threads."
type ThreadPage {
  items: [Thread!]!
  "How many there are in all, so a caller can page."
  total: Int!
  "A cursor for the page after this one, to be sent back as \`after\`. There exactly when at least one more follows this page in the order the list is in. Never under a \`sort\` by \`subject\`, which has no cursor: there a page says nothing of what follows it, and \`total\` says how far the list goes."
  next: String
}

input ThreadSubjectFilter {
  "Exactly this value."
  is: String
  "Text that holds this, anywhere in it. The letters A to Z match in either case."
  contains: String
}

"What a list of threads is narrowed to: the ones that hold all of what is given. A field given with nothing in it is refused, since it would narrow nothing."
input ThreadFilter {
  subject: ThreadSubjectFilter
}

enum ThreadSortField {
  id
  subject
}

"What a list of threads is put in order of. Those that are equal in it come in the order of their keys, and one that holds nothing in it comes last either way."
input ThreadSort {
  by: ThreadSortField!
  "The largest first. Left out, the smallest first."
  descending: Boolean = false
}

type Message {
  id: ID!
  threadId: ID!
  "The thread that \\"threadId\\" points at. Null where it points at none, and where the one it points at is not the caller's to read."
  thread: Thread
  body: String!
  createdAt: DateTime!
}

"A page of messages."
type MessagePage {
  items: [Message!]!
  "How many there are in all, so a caller can page."
  total: Int!
  "A cursor for the page after this one, to be sent back as \`after\`. There exactly when at least one more follows this page in the order the list is in. Never under a \`sort\` by \`body\`, which has no cursor: there a page says nothing of what follows it, and \`total\` says how far the list goes."
  next: String
}

input MessageThreadIdFilter {
  "Exactly this value."
  is: ID
}

input MessageBodyFilter {
  "Exactly this value."
  is: String
  "Text that holds this, anywhere in it. The letters A to Z match in either case."
  contains: String
}

input MessageCreatedAtFilter {
  "This, or anything after it."
  from: DateTime
  "This, or anything before it."
  to: DateTime
}

"What a list of messages is narrowed to: the ones that hold all of what is given. A field given with nothing in it is refused, since it would narrow nothing."
input MessageFilter {
  threadId: MessageThreadIdFilter
  body: MessageBodyFilter
  createdAt: MessageCreatedAtFilter
}

enum MessageSortField {
  id
  threadId
  body
  createdAt
}

"What a list of messages is put in order of. Those that are equal in it come in the order of their keys, and one that holds nothing in it comes last either way."
input MessageSort {
  by: MessageSortField!
  "The largest first. Left out, the smallest first."
  descending: Boolean = false
}

"A whole message, as it is sent. What each field may hold is checked when it is written, as the routes check it."
input MessageInput {
  threadId: ID!
  body: String!
}

type Query {
  "One thread, by its id. Null where there is none of that key, and where there is one that is not the caller's to read."
  thread(id: ID!): Thread
  "A page of the threads the caller may list."
  threads(
    "Which threads. Left out, all the caller may list."
    filter: ThreadFilter
    "What to put them in order of. Left out, the list is in its own order. By \`subject\` the list has no cursor, since a cursor holds the value and text with no maximum length, or one over 256 characters, would make it too long to send back: such a list is read on by \`offset\`."
    sort: ThreadSort
    "How many to return: 50 where left out, and 200 at most."
    limit: Int
    "How many to skip. Not with \`after\`, which is another way to say where a page starts."
    offset: Int
    "Where to read on from: the \`next\` a page of this list answered, handed back as it came. Refused under a \`sort\` by \`subject\`: no page in that order gives a cursor, and it is read on by \`offset\`."
    after: String
  ): ThreadPage
  "A page of the messages the caller may list."
  messages(
    "Which messages. Left out, all the caller may list."
    filter: MessageFilter
    "What to put them in order of. Left out, the list is in its own order. By \`body\` the list has no cursor, since a cursor holds the value and text with no maximum length, or one over 256 characters, would make it too long to send back: such a list is read on by \`offset\`."
    sort: MessageSort
    "How many to return: 50 where left out, and 200 at most."
    limit: Int
    "How many to skip. Not with \`after\`, which is another way to say where a page starts."
    offset: Int
    "Where to read on from: the \`next\` a page of this list answered, handed back as it came. Refused under a \`sort\` by \`body\`: no page in that order gives a cursor, and it is read on by \`offset\`."
    after: String
  ): MessagePage
}

"Each field is a write of its own, in a transaction of its own, and they are made one after another in the order they are asked for. A request with several is not atomic: one that is refused leaves the ones before it made, and the ones after it are made too. A request that fails (a status of 500) makes none after the one that failed, and those before it stand."
type Mutation {
  "Creates a message, and answers it as it was stored."
  createMessage(input: MessageInput!): Message
}
`);
  });

  it("has no type to be told of changes by, and none to write through where nothing can be written", () => {
    const { text: document, schema } = written(resources);
    const { text: unwritten, schema: reads } = written(order([field("title", text)]));

    expect(document).not.toMatch(/^type Subscription\b/m);
    expect(unwritten).not.toMatch(/^type Mutation\b/m);
    expect([reads.mutation, reads.versions]).toEqual([[], []]);
    expect(unwritten).not.toMatch(/^input Order(Input|Changes)\b/m);
    expect(document).not.toContain("_version");
    expect(schema.definitions.map((one) => one.name)).not.toContain("Query");
  });

  it("has one field of Query for each handler that reads, and none for an operation left out", () => {
    const { schema } = written(resources);

    // A message has a list and no read, by its operations.
    expect(schema.query.map((one) => [one.name, one.resource, one.operation])).toEqual([
      ["thread", "Thread", "read"],
      ["threads", "Thread", "list"],
      ["messages", "Message", "list"],
    ]);
  });

  it("answers every field of Query with something that may be null", () => {
    // One refusal then blanks its own field and not the ones asked beside it.
    expect(written(resources).schema.query.map((one) => one.type.required)).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("what a field is typed as", () => {
  it("types a whole number Int only where its stated bounds fit 32 bits, as its column is", () => {
    const bounded = (min: number | undefined, max: number | undefined): FieldShape => ({
      kind: "number",
      integer: true,
      ...(min === undefined ? {} : { min: { value: min } }),
      ...(max === undefined ? {} : { max: { value: max } }),
    });
    const { text: document } = written(
      order([
        field("small", bounded(0, 100)),
        field("edge", bounded(-2147483648, 2147483647)),
        field("over", bounded(0, 2147483648)),
        field("under", bounded(-2147483649, 0)),
        field("open", bounded(0, undefined)),
        field("free", whole),
        field("price", { kind: "number", integer: false }),
      ]),
    );

    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  small: Int!
  edge: Int!
  "A whole number."
  over: Float!
  "A whole number."
  under: Float!
  "A whole number."
  open: Float!
  "A whole number."
  free: Float!
  price: Float!
}`);
  });

  it("declares a scalar for a day and one for a point in time, each only where a field is one", () => {
    const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
    const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
    // Held as a `Date` by the app: a point in time whatever `time` says.
    const held: FieldShape = { kind: "date", time: false, encoding: "date-object" };
    const both = written(order([field("due", day), field("seen", instant), field("made", held)]));

    expect(definition(both.text, "type Order")).toBe(`type Order {
  id: ID!
  due: Date!
  seen: DateTime!
  made: DateTime!
}`);
    expect(
      both.schema.definitions.filter((one) => one.kind === "scalar").map((one) => one.name),
    ).toEqual(["Date", "DateTime"]);
    expect(
      written(order([field("due", day)]))
        .schema.definitions.filter((one) => one.kind === "scalar")
        .map((one) => one.name),
    ).toEqual(["Date"]);
    expect(written(order([field("title", text)])).text).not.toContain("scalar");
  });

  it("requires a field of the record's own where every record has it and it is never null", () => {
    const { text: document } = written(
      order([
        field("always", text),
        field("sometimes", text, { optional: true }),
        field("blank", text, { nullable: true }),
        field("tags", listOf(text), { optional: true }),
        field("flags", listOf(truth)),
      ]),
    );

    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  always: String!
  sometimes: String
  blank: String
  tags: [String!]
  flags: [Boolean!]!
}`);
  });

  it("types a key that is text or a uuid as ID, and one that is a whole number as its number", () => {
    const code = written(order([field("code", text), field("title", text)], { key: "code" }));
    const number = written(
      order(
        [
          field("number", {
            kind: "number",
            integer: true,
            min: { value: 1 },
            max: { value: 9999 },
          }),
          field("title", text),
        ],
        { key: "number" },
      ),
    );

    expect(definition(code.text, "type Order")).toBe(`type Order {
  code: ID!
  title: String!
}`);
    // The value a client reads is the value the routes send: 7, and not "7".
    expect(definition(number.text, "type Order")).toBe(`type Order {
  number: Int!
  title: String!
}`);
    // Asked for by `id` and as an ID all the same: a handler is handed a key as text.
    expect(number.text).toContain("  order(id: ID!): Order\n");
    expect(number.text).toContain('"One order, by its number. Null where');
  });

  it("names a nested value by its path, a list's items in the singular, and requires nothing inside one", () => {
    const { text: document, said } = written(
      order([
        field(
          "shipTo",
          group(
            within(["shipTo", "street"], text),
            within(["shipTo", "geo"], group(within(["shipTo", "geo", "lat"], whole))),
          ),
        ),
        field(
          "lines",
          listOf(
            group(
              within(["lines", "*", "sku"], text),
              within(["lines", "*", "kind"], choice("part", "labour")),
              within(["lines", "*", "tags"], listOf(text)),
            ),
          ),
        ),
      ]),
    );

    expect(said).toEqual([]);
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  shipTo: OrderShipTo!
  lines: [OrderLine!]!
}`);
    // Required by its schema and not here: a nested value is stored whole,
    // and a record made before the field was added does not have it.
    expect(definition(document, "type OrderShipTo")).toBe(`type OrderShipTo {
  street: String
  geo: OrderShipToGeo
}`);
    expect(definition(document, "type OrderShipToGeo")).toBe(`type OrderShipToGeo {
  "A whole number."
  lat: Float
}`);
    expect(definition(document, "type OrderLine")).toBe(`type OrderLine {
  sku: String
  kind: OrderLineKind
  tags: [String!]
}`);
    expect(definition(document, "enum OrderLineKind")).toBe(`enum OrderLineKind {
  part
  labour
}`);
  });
});

describe("a list", () => {
  it("lets an item be null only where its schema says one may be", () => {
    const { text: document, said } = written(
      order([
        field("tags", { kind: "array", of: text, nullableItems: true }),
        field("names", listOf(text)),
        field(
          "inner",
          group(
            within(["inner", "marks"], { kind: "array", of: truth, nullableItems: true }),
            within(["inner", "codes"], listOf(text)),
          ),
        ),
        // A list of lists, where a row may be null and nothing in a row may.
        field("grid", { kind: "array", of: listOf(text), nullableItems: true }),
      ]),
    );

    expect(said).toEqual([]);
    // One null in a list typed `[String!]` fails the field, and through a page
    // typed `[Order!]!` every record beside it: a project that keeps its own
    // validator stores such an item, so the type has to allow it.
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  tags: [String]!
  names: [String!]!
  inner: OrderInner!
  grid: [[String!]]!
}`);
    expect(definition(document, "type OrderInner")).toBe(`type OrderInner {
  marks: [Boolean]
  codes: [String!]
}`);
  });
});

describe("a choice among options", () => {
  it("is an enum where every option is a name an enum can hold", () => {
    const { text: document, said } = written(order([field("status", choice("draft", "live"))]));

    expect(said).toEqual([]);
    expect(definition(document, "type Order")).toContain("  status: OrderStatus!");
    expect(definition(document, "enum OrderStatus")).toBe(`enum OrderStatus {
  draft
  live
}`);
    // And is what its list is narrowed by.
    expect(definition(document, "input OrderStatusFilter")).toBe(`input OrderStatusFilter {
  "Exactly this value."
  is: OrderStatus
}`);
  });

  it.each([
    ["a hyphen", ["draft", "in-progress"]],
    ["a word GraphQL keeps", ["true", "false"]],
    ["a digit first", ["2nd", "third"]],
    ["two underscores first", ["__typename", "other"]],
    ["nothing at all", ["", "other"]],
  ])("is text where an option is not such a name: %s", (_name, options) => {
    const { text: document, said } = written(order([field("status", choice(...options))]));

    expect(codes(said)).toEqual([["graphql/enum-as-text", "status"]]);
    expect(said[0]?.severity).toBe("warning");
    expect(document).not.toContain("enum OrderStatus");
    // Its options are said where its type no longer says them, and never
    // respelled: `in-progress` is not `IN_PROGRESS` anywhere.
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  ${graphString(`One of ${options.map((option) => JSON.stringify(option)).join(", ")}.`)}
  status: String!
}`);
    expect(definition(document, "input OrderStatusFilter")).toContain("  is: String");
  });

  it("is its number type where the options are numbers", () => {
    const { text: document, said } = written(
      order([field("stars", choice(1, 2, 3)), field("rate", choice(0.5, 1.5))]),
    );

    expect(codes(said)).toEqual([
      ["graphql/enum-as-text", "stars"],
      ["graphql/enum-as-text", "rate"],
    ]);
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  "One of 1, 2, 3."
  stars: Int!
  "One of 0.5, 1.5."
  rate: Float!
}`);
  });

  it("is left out where the options are text and numbers together", () => {
    const { text: document, said } = written(
      order([field("title", text), field("level", choice("low", 2))]),
    );

    expect(codes(said)).toEqual([["graphql/field-left-out", "level"]]);
    expect(said[0]?.message).toContain("a choice among text and numbers together");
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  title: String!
}`);
  });

  it("is text where two enums would have one name, and each is told of the other", () => {
    // `Order` with `lineKind`, and `lines.*.kind`: both would be OrderLineKind.
    const { text: document, said } = written(
      order([
        field("lineKind", choice("a", "b")),
        field("lines", listOf(group(within(["lines", "*", "kind"], choice("c", "d"))))),
      ]),
    );

    expect(codes(said)).toEqual([
      ["graphql/enum-as-text", "lineKind"],
      ["graphql/enum-as-text", "lines.*.kind"],
    ]);
    expect(said.map((one) => one.message.includes('"OrderLineKind"'))).toEqual([true, true]);
    // No enum is called it, so neither is told that something is.
    expect(document).not.toContain("enum OrderLineKind");
    expect(
      said.filter((one) => /in the schema has|keeps for something else/.test(one.message)),
    ).toEqual([]);
    expect(said[0]?.message).toContain(
      'the enum would be called "OrderLineKind", as the enum of "lines.*.kind" of Order would, and a name two would have is given to neither',
    );
    expect(said[1]?.message).toContain('as the enum of "lineKind" of Order would');
    expect(definition(document, "type Order")).toContain("  lineKind: String!");
    expect(definition(document, "type OrderLine")).toContain("  kind: String");
  });

  it("is text where its enum would have a name something in the schema has", () => {
    // `Order` with `sortField`, which would be OrderSortField: the fields its list is sorted by.
    const { text: document, said } = written(
      order([field("title", text), field("sortField", choice("a", "b"))]),
    );

    expect(codes(said)).toEqual([["graphql/enum-as-text", "sortField"]]);
    expect(said[0]?.message).toContain(
      'the enum would be called "OrderSortField", a name the schema keeps for something else',
    );
    expect(definition(document, "enum OrderSortField")).toContain("  title\n");
    expect(definition(document, "type Order")).toContain("  sortField: String!");
  });
});

describe("what the schema cannot say is left out, and said", () => {
  it.each([
    [
      "a value of several shapes",
      { kind: "union", variants: [text, whole] },
      "one of several shapes",
    ],
    ["a file", { kind: "file", multiple: false }, "is a file"],
    ["a shape nothing could read", { kind: "unsupported", reason: "no type" }, "could not be read"],
    ["a list of any of them", listOf({ kind: "file", multiple: true }), "is a file"],
  ] as const)("%s", (_name, shape, words) => {
    const { text: document, said } = written(order([field("title", text), field("odd", shape)]));

    expect(codes(said)).toEqual([["graphql/field-left-out", "odd"]]);
    expect(said[0]?.severity).toBe("warning");
    expect(said[0]?.message).toContain(words);
    expect(said[0]?.message).toContain("The routes carry it as before.");
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  title: String!
}`);
  });

  it("a field whose name GraphQL cannot say, with what its list is narrowed and sorted by", () => {
    const {
      text: document,
      said,
      schema,
    } = written(
      order([
        field("title", text),
        field("bed-number", whole),
        field("2nd", text),
        field("__typename", text),
        field("naïve", text),
      ]),
    );

    expect(codes(said)).toEqual([
      ["graphql/field-left-out", "bed-number"],
      ["graphql/field-left-out", "2nd"],
      ["graphql/field-left-out", "__typename"],
      ["graphql/field-left-out", "naïve"],
    ]);
    expect(definition(document, "type Order")).toBe(`type Order {
  id: ID!
  title: String!
}`);
    // Never respelled: no `bed_number`, and no filter or sort by it either.
    expect(document).not.toMatch(/bed|2nd|typename|na.ve/i);
    expect(definition(document, "input OrderFilter")).toBe(
      `${graphString("What a list of orders is narrowed to: the ones that hold all of what is given. A field given with nothing in it is refused, since it would narrow nothing.")}
input OrderFilter {
  title: OrderTitleFilter
}`,
    );
    expect(definition(document, "enum OrderSortField")).toBe(`enum OrderSortField {
  id
  title
}`);
    expect(schema.omissions.map((one) => one.kind)).toEqual(["field", "field", "field", "field"]);
  });

  it("a field inside a nested value, at its whole path", () => {
    const { text: document, said } = written(
      order([
        field(
          "shipTo",
          group(
            within(["shipTo", "street"], text),
            within(["shipTo", "post-code"], text),
            within(["shipTo", "plan"], { kind: "union", variants: [text, whole] }),
          ),
        ),
      ]),
    );

    expect(codes(said)).toEqual([
      ["graphql/field-left-out", "shipTo.post-code"],
      ["graphql/field-left-out", "shipTo.plan"],
    ]);
    expect(definition(document, "type OrderShipTo")).toBe(`type OrderShipTo {
  street: String
}`);
  });

  it("a nested value nothing inside which can be said, once and as a whole", () => {
    const { text: document, said } = written(
      order([
        field("title", text),
        field("extra", group(within(["extra", "a-b"], text), within(["extra", "c.d"], text))),
      ]),
    );

    // A type with no field is not GraphQL.
    expect(codes(said)).toEqual([["graphql/field-left-out", "extra"]]);
    expect(said[0]?.message).toContain("nothing inside it can be said");
    expect(document).not.toContain("OrderExtra");
  });

  it("two nested values whose types would have one name: neither", () => {
    const { text: document, said } = written(
      order([
        field("title", text),
        field("line", group(within(["line", "sku"], text))),
        field("lines", listOf(group(within(["lines", "*", "sku"], text)))),
      ]),
    );

    expect(codes(said)).toEqual([
      ["graphql/field-left-out", "line"],
      ["graphql/field-left-out", "lines"],
    ]);
    expect(said.map((one) => one.message.includes('"OrderLine"'))).toEqual([true, true]);
    expect(document).not.toContain("OrderLine");
    // Nothing in the schema is called it, so neither is told that something
    // is: a person who looked for it would find nothing. Each is told which
    // other field would have the name.
    expect(
      said.filter((one) => /in the schema has|keeps for something else/.test(one.message)),
    ).toEqual([]);
    expect(said[0]?.message).toContain(
      'is a nested value whose type would be called "OrderLine", as the type of "lines" of Order would, and a name two would have is given to neither',
    );
    expect(said[1]?.message).toContain('as the type of "line" of Order would');
  });

  it("a name three would have, across resources and kinds: each is told of the other two", () => {
    // OrderLineKind: a choice of Order, a nested value of Order, and a choice of OrderLine.
    const { text: document, said } = written(
      resourcesOf(
        {
          name: "Order",
          fields: [
            field("title", text),
            field("lineKind", choice("a", "b")),
            field("line_kind", group(within(["line_kind", "n"], whole))),
          ],
        },
        { name: "OrderLine", fields: [field("kind", choice("c", "d"))] },
      ),
    );

    // And the two choices are narrowed by inputs of one name, which is said
    // of each as well.
    expect(document).not.toContain("OrderLineKind");
    expect(codes(said)).toEqual([
      ["graphql/enum-as-text", "lineKind"],
      ["graphql/field-left-out", "line_kind"],
      ["graphql/argument-left-out", "lineKind"],
      ["graphql/enum-as-text", "kind"],
      ["graphql/argument-left-out", "kind"],
    ]);
    expect(said[0]?.message).toContain(
      'as the type of "line_kind" of Order and the enum of "kind" of OrderLine would, and a name several would have is given to none of them',
    );
    expect(said[1]?.message).toContain(
      'as the enum of "lineKind" of Order and the enum of "kind" of OrderLine would',
    );
    expect(said[3]?.message).toContain(
      'as the enum of "lineKind" of Order and the type of "line_kind" of Order would',
    );
    expect(said[4]?.message).toContain(
      'as the filter input for "lineKind" of Order would, and a name two would have is given to neither',
    );
    expect(
      said.filter((one) => /in the schema has|keeps for something else/.test(one.message)),
    ).toEqual([]);
  });

  it("a nested value whose type would have a name a resource takes: the resource keeps it", () => {
    // `Order` with a nested `page`, which would be OrderPage: the page of orders.
    const own = written(
      order([field("title", text), field("page", group(within(["page", "n"], whole)))]),
    );

    expect(codes(own.said)).toEqual([["graphql/field-left-out", "page"]]);
    // The name is the resource's own here, and that is what is said.
    expect(own.said[0]?.message).toContain(
      'whose type would be called "OrderPage", a name the schema keeps for something else',
    );
    expect(definition(own.text, "type OrderPage")).toContain("  items: [Order!]!");

    // Kept where orders have no list too, and then nothing is called it: so
    // the message does not say that something in the schema has the name.
    const unlisted = written(
      order([field("title", text), field("page", group(within(["page", "n"], whole)))], {
        operations: ["read"],
      }),
    );

    expect(codes(unlisted.said)).toEqual([["graphql/field-left-out", "page"]]);
    expect(unlisted.text).not.toContain("OrderPage");
    expect(unlisted.said[0]?.message).toContain(
      'would be called "OrderPage", a name the schema keeps for something else',
    );
    expect(unlisted.said[0]?.message).not.toContain("in the schema has");

    // And a name another resource takes.
    const other = written(
      resourcesOf(
        {
          name: "Order",
          fields: [field("title", text), field("line", group(within(["line", "n"], whole)))],
        },
        { name: "OrderLine", fields: [field("sku", text)] },
      ),
    );

    expect(codes(other.said)).toEqual([["graphql/field-left-out", "line"]]);
    expect(definition(other.text, "type OrderLine")).toBe(`type OrderLine {
  id: ID!
  sku: String!
}`);
  });

  it("a nested value whose path has no letter a name takes", () => {
    const { said } = written(
      order([field("title", text), field("_", group(within(["_", "n"], whole)))]),
    );

    expect(codes(said)).toEqual([["graphql/field-left-out", "_"]]);
    expect(said[0]?.message).toContain("its type has nothing to be called");
  });

  it("a whole resource, where not one of its fields can be said", () => {
    const {
      text: document,
      said,
      schema,
    } = written(
      resourcesOf(
        { name: "Order", fields: [field("title", text)] },
        {
          name: "Odd",
          fields: [field("the-key", text), field("a-b", text)],
          options: { key: "the-key" },
        },
      ),
    );

    expect(codes(said)).toEqual([
      ["graphql/resource-left-out", ""],
      ["graphql/field-left-out", "the-key"],
      ["graphql/field-left-out", "a-b"],
    ]);
    expect(said[0]?.message).toContain("Odd is left out of the GraphQL schema");
    expect(document).not.toContain("Odd");
    expect(schema.query.map((one) => one.resource)).toEqual(["Order", "Order"]);
  });
});

describe("a field that follows a reference", () => {
  const thread: Stated = { name: "Thread", fields: [field("subject", text)] };
  const pointing = (name: string): FieldNode =>
    field(name, uuid, { references: { resource: "Thread" } });
  const message = (...fields: readonly FieldNode[]): Written =>
    written(resourcesOf(thread, { name: "Message", fields }));

  it.each([
    ["threadId", "thread"],
    ["thread_id", "thread"],
    ["about", "aboutRecord"],
    ["Id", "IdRecord"],
  ])("is named for the field that holds the key: %s gives %s", (holder, name) => {
    const { text: document, said } = message(pointing(holder));

    expect(said).toEqual([]);
    expect(definition(document, "type Message")).toBe(`type Message {
  id: ID!
  ${holder}: ID!
  ${graphString(`The thread that "${holder}" points at. Null where it points at none, and where the one it points at is not the caller's to read.`)}
  ${name}: Thread
}`);
  });

  it("takes its second name where the record has a field of the first, in the type or not", () => {
    const kept = message(pointing("threadId"), field("thread", text));
    // Left out of the type, and its name is still the record's: a field that
    // comes back the day unions are typed should not find its name gone.
    const unsaid = message(
      pointing("threadId"),
      field("thread", { kind: "union", variants: [text, whole] }),
    );

    expect(definition(kept.text, "type Message")).toContain("  threadIdRecord: Thread");
    expect(definition(unsaid.text, "type Message")).toContain("  threadIdRecord: Thread");
    expect(definition(unsaid.text, "type Message")).not.toContain("  thread: ");
  });

  it("is not there where both names are taken, and the run says so", () => {
    const { text: document, said } = message(
      pointing("threadId"),
      field("thread", text),
      field("threadIdRecord", text),
    );

    expect(codes(said)).toEqual([["graphql/reference-unnamed", "threadId"]]);
    expect(said[0]?.severity).toBe("warning");
    expect(said[0]?.message).toContain('"thread" and "threadIdRecord" are both taken');
    // The key is still there to read.
    expect(definition(document, "type Message")).toBe(`type Message {
  id: ID!
  threadId: ID!
  thread: String!
  threadIdRecord: String!
}`);
  });

  it("gives two references two names, the second never the first's", () => {
    const { text: document } = message(pointing("threadId"), pointing("thread_id"));

    expect(definition(document, "type Message")).toContain("  thread: Thread\n");
    expect(definition(document, "type Message")).toContain("  thread_idRecord: Thread");
  });

  // What serves the schema asks a handler for exactly these fields, and
  // takes every other field of a record from the record. So the list is the
  // fields the document has, each with the field that holds its key: one that
  // is missing here is a field answered `null` for ever, and one that is here
  // and not in the document is never asked.
  it("says as data which fields they are, each with the field that holds its key", () => {
    const both = message(pointing("threadId"), pointing("thread_id"), field("about", text));
    const neither = message(
      pointing("threadId"),
      field("thread", text),
      field("threadIdRecord", text),
    );
    const unread = written(
      resourcesOf(
        { ...thread, options: { operations: ["list", "create"] } },
        { name: "Message", fields: [pointing("threadId")] },
      ),
    );

    expect(both.schema.follows).toEqual([
      { type: "Message", name: "thread", by: "threadId", resource: "Thread" },
      { type: "Message", name: "thread_idRecord", by: "thread_id", resource: "Thread" },
    ]);
    both.schema.follows.forEach(({ name }) => {
      expect(definition(both.text, "type Message")).toContain(`  ${name}: Thread`);
    });
    expect(neither.schema.follows).toEqual([]);
    expect(unread.schema.follows).toEqual([]);
  });

  it("is only where the other resource can be read at all", () => {
    const unread = written(
      resourcesOf(
        { ...thread, options: { operations: ["list", "create"] } },
        { name: "Message", fields: [pointing("threadId")] },
      ),
    );

    expect(unread.said).toEqual([]);
    expect(definition(unread.text, "type Message")).toBe(`type Message {
  id: ID!
  threadId: ID!
}`);
  });

  it("keeps a key that is a whole number as a number, and one that is text as an ID", () => {
    const { text: document } = written(
      resourcesOf(
        { name: "Desk", fields: [field("number", whole)], options: { key: "number" } },
        { name: "Badge", fields: [field("code", text)], options: { key: "code" } },
        {
          name: "Member",
          fields: [
            field("deskNumber", whole, { references: { resource: "Desk" }, optional: true }),
            field("badgeCode", text, { references: { resource: "Badge" } }),
            field("mentorId", uuid, { references: { resource: "Member" }, nullable: true }),
          ],
        },
      ),
    );

    expect(definition(document, "type Member")).toBe(`type Member {
  id: ID!
  "A whole number."
  deskNumber: Float
  ${graphString(`The desk that "deskNumber" points at. Null where it points at none, and where the one it points at is not the caller's to read.`)}
  deskNumberRecord: Desk
  badgeCode: ID!
  ${graphString(`The badge that "badgeCode" points at. Null where it points at none, and where the one it points at is not the caller's to read.`)}
  badgeCodeRecord: Badge
  mentorId: ID
  ${graphString(`The member that "mentorId" points at. Null where it points at none, and where the one it points at is not the caller's to read.`)}
  mentor: Member
}`);
  });
});

describe("what a list is asked by", () => {
  it("offers each field the ways the routes narrow by it, and no other", () => {
    const { text: document } = written(
      order([
        field("title", text),
        field("count", whole),
        field("price", { kind: "number", integer: false }),
        field("done", truth),
        field("due", { kind: "date", time: false, encoding: "iso-string" }),
        field("secret", { kind: "string", format: "password" }),
        field("tags", listOf(text)),
      ]),
    );

    expect(definition(document, "input OrderTitleFilter")).toBe(`input OrderTitleFilter {
  "Exactly this value."
  is: String
  "Text that holds this, anywhere in it. The letters A to Z match in either case."
  contains: String
}`);
    expect(definition(document, "input OrderCountFilter")).toBe(`input OrderCountFilter {
  "Exactly this value."
  is: Float
  "This, or anything after it."
  from: Float
  "This, or anything before it."
  to: Float
}`);
    // A fraction equal to another is a question about rounding: a range only.
    expect(definition(document, "input OrderPriceFilter")).toBe(`input OrderPriceFilter {
  "This, or anything after it."
  from: Float
  "This, or anything before it."
  to: Float
}`);
    expect(definition(document, "input OrderDoneFilter")).toBe(`input OrderDoneFilter {
  "Exactly this value."
  is: Boolean
}`);
    expect(definition(document, "input OrderDueFilter")).toBe(`input OrderDueFilter {
  "This, or anything after it."
  from: Date
  "This, or anything before it."
  to: Date
}`);
    // A secret narrows nothing and orders nothing, and a list is not one value.
    expect(document).not.toContain("OrderSecretFilter");
    expect(document).not.toContain("OrderTagsFilter");
    expect(
      definition(document, "input OrderFilter")
        ?.split("\n")
        .slice(2, -1)
        .map((line) => line.trim()),
    ).toEqual([
      "title: OrderTitleFilter",
      "count: OrderCountFilter",
      "price: OrderPriceFilter",
      "done: OrderDoneFilter",
      "due: OrderDueFilter",
    ]);
    expect(definition(document, "enum OrderSortField")).toBe(`enum OrderSortField {
  id
  title
  count
  price
  done
  due
}`);
  });

  it("says which filter it could not name, and offers the rest", () => {
    // `a_b` and `aB` would both be narrowed by an OrderABFilter.
    const { text: document, said } = written(
      order([field("title", text), field("a_b", text), field("aB", text)]),
    );

    expect(codes(said)).toEqual([
      ["graphql/argument-left-out", "a_b"],
      ["graphql/argument-left-out", "aB"],
    ]);
    expect(said[0]?.severity).toBe("warning");
    expect(said[0]?.message).toContain('"OrderABFilter"');
    expect(document).not.toContain("OrderABFilter");
    // No input is called it, so neither is told that something has the name.
    expect(
      said.filter((one) => /in the schema has|keeps for something else/.test(one.message)),
    ).toEqual([]);
    expect(said[0]?.message).toContain(
      'its input would be called "OrderABFilter", as the filter input for "aB" of Order would, and a name two would have is given to neither',
    );
    expect(said[1]?.message).toContain('as the filter input for "a_b" of Order would');

    // The same of two spellings of a key another record is pointed at by.
    const member = written(
      resourcesOf({ name: "Member", fields: [field("x_id", text), field("xId", text)] }),
    );

    expect(codes(member.said)).toEqual([
      ["graphql/argument-left-out", "x_id"],
      ["graphql/argument-left-out", "xId"],
    ]);
    expect(member.text).not.toContain("MemberXIdFilter");
    expect(
      member.said.filter((one) => /in the schema has|keeps for something else/.test(one.message)),
    ).toEqual([]);
    expect(member.said[0]?.message).toContain('as the filter input for "xId" of Member would');

    // A filter whose name a nested value would have too: a type and an input.
    const crossed = written(
      order([field("x", text), field("xFilter", group(within(["xFilter", "n"], whole)))]),
    );

    expect(codes(crossed.said)).toEqual([
      ["graphql/field-left-out", "xFilter"],
      ["graphql/argument-left-out", "x"],
    ]);
    expect(crossed.said[0]?.message).toContain(
      'as the filter input for "x" of Order would, and a name two would have is given to neither',
    );
    expect(crossed.said[1]?.message).toContain('as the type of "xFilter" of Order would');
    // Both are still fields, and still sorted by: only the filter met.
    expect(definition(document, "type Order")).toContain("  a_b: String!\n  aB: String!");
    expect(definition(document, "enum OrderSortField")).toContain("  a_b\n  aB");
    expect(definition(document, "input OrderFilter")).toContain("  title: OrderTitleFilter\n}");
  });

  it("says which field it cannot sort by: one called as a value already is", () => {
    const { text: document, said } = written(order([field("title", text), field("null", text)]));

    expect(codes(said)).toEqual([["graphql/argument-left-out", "null"]]);
    expect(said[0]?.message).toContain("cannot have a value called true, false or null");
    expect(definition(document, "enum OrderSortField")).toBe(`enum OrderSortField {
  id
  title
}`);
    // A field may be called it, and so may what a list is narrowed by.
    expect(definition(document, "type Order")).toContain("  null: String!");
    expect(definition(document, "input OrderFilter")).toContain("  null: OrderNullFilter");
  });

  it("has no cursor where the routes have none", () => {
    // A key of text with no maximum length is too long for a cursor.
    const { text: document } = written(
      order([field("code", text), field("title", text)], { key: "code" }),
    );

    expect(definition(document, "type OrderPage")).toBe(`"A page of orders."
type OrderPage {
  items: [Order!]!
  "How many there are in all, so a caller can page."
  total: Int!
}`);
    expect(definition(document, "type Query")).not.toContain("after: String");
    expect(definition(document, "type Query")).toContain(
      '"How many to skip, which is the one way to say where a page starts: this list has no cursor."\n    offset: Int',
    );
  });

  it("says under which sorts a list has no cursor, where it has one under the others", () => {
    // Text with no maximum length is too long for a cursor to hold. Sorted by
    // it the routes answer no `next` and refuse `after`, and a client that
    // followed `next` to the end would take one page for the whole list.
    const { text: document } = written(
      order([
        field("code", { kind: "string", max: { value: 20 } }),
        field("title", text),
        field("note", text),
      ]),
    );

    expect(definition(document, "type OrderPage")).toContain(
      'in the order the list is in. Never under a `sort` by `title` or `note`, which has no cursor: there a page says nothing of what follows it, and `total` says how far the list goes."\n  next: String',
    );
    expect(definition(document, "type Query")).toContain(
      'handed back as it came. Refused under a `sort` by `title` or `note`: no page in that order gives a cursor, and it is read on by `offset`."\n    after: String',
    );
    expect(definition(document, "type Query")).toContain(
      'Left out, the list is in its own order. By `title` or `note` the list has no cursor, since a cursor holds the value and text with no maximum length, or one over 256 characters, would make it too long to send back: such a list is read on by `offset`."\n    sort: OrderSort',
    );

    // Only a field the schema sorts by is named. `null` is no value of the
    // enum and `bed-number` no field of the type: no client can sort by either.
    const unnamed = written(order([field("null", text), field("bed-number", text)]));

    expect(definition(unnamed.text, "type OrderPage")).toContain(
      'in the order the list is in."\n  next: String',
    );
    expect(unnamed.text).not.toMatch(/has no cursor|Refused under|bed-number/);

    const mixed = written(order([field("title", text), field("null", text)]));

    expect(definition(mixed.text, "type OrderPage")).toContain(
      "Never under a `sort` by `title`, which has no cursor",
    );
    expect(definition(mixed.text, "type Query")).toContain("Refused under a `sort` by `title`:");

    // And nothing is said where every order has a cursor.
    const every = written(order([field("code", { kind: "string", max: { value: 20 } })]));

    expect(every.text).not.toMatch(/has no cursor|Refused under/);
  });

  it("has no list and no page where the resource has none, and no record where it has no read", () => {
    const read = written(order([field("title", text)], { operations: ["read", "create"] }));
    const list = written(order([field("title", text)], { operations: ["list"] }));

    expect(read.schema.query.map((one) => one.name)).toEqual(["order"]);
    expect(read.text).not.toMatch(/OrderPage|OrderFilter|OrderSort/);
    expect(list.schema.query.map((one) => one.name)).toEqual(["orders"]);
    expect(list.text).not.toContain("order(id");
  });
});

describe("names that meet stop the schema", () => {
  it("refuses a resource called what GraphQL keeps for itself, every such name", () => {
    // Named after it is derived: a resource refuses some of these names on
    // its own account (`String`, which a module already uses), and the schema
    // refuses every one on its own, whoever hands it the resource.
    const refused = GRAPH_NAMES.map((name) =>
      refusal(
        order([field("title", text)]).map((resource) => ({
          ...resource,
          name,
          plural: `${name}s`,
        })),
      ),
    );

    expect(refused.map((said) => said.map((one) => [one.severity, one.code]))).toEqual(
      GRAPH_NAMES.map(() => [["error", "graphql/name-taken"]]),
    );
    expect(refused[0]?.[0]?.message).toContain(
      'two types called "Query": GraphQL itself and the resource "Query"',
    );
    // A name that only resembles one is a resource like any other.
    expect(refusal(resourcesOf({ name: "Queries", fields: [field("title", text)] }))).toEqual([]);
  });

  it("refuses two resources that would declare one type between them", () => {
    const said = refusal(
      resourcesOf(
        { name: "Order", fields: [field("title", text)] },
        { name: "OrderPage", fields: [field("title", text)] },
      ),
    );

    expect(said.map((one) => one.code)).toEqual(["graphql/name-taken"]);
    expect(said[0]?.message).toContain(
      'two types called "OrderPage": a page of "Order" and the resource "OrderPage"',
    );
    expect(said[0]?.message).toContain('another "name"');
  });

  it("holds every name a resource takes, whether or not it declares it today", () => {
    // With no list, `Order` declares no OrderSortField. The day it has one it
    // would, so the name is refused the day it is chosen.
    expect(
      refusal(
        resourcesOf(
          { name: "Order", fields: [field("title", text)], options: { operations: ["read"] } },
          { name: "OrderSortField", fields: [field("title", text)] },
        ),
      ).map((one) => one.code),
    ).toEqual(["graphql/name-taken"]);
  });

  it("refuses two fields of Query of one name, and says to change a name or a plural", () => {
    const said = refusal(
      resourcesOf(
        { name: "Order", fields: [field("title", text)] },
        { name: "Orders", fields: [field("title", text)] },
      ),
    );

    expect(said.map((one) => one.code)).toEqual(["graphql/name-taken"]);
    expect(said[0]?.message).toContain(
      'two fields called "orders" to ask for: the list of "Order" and one record of "Orders"',
    );
    expect(said[0]?.message).toContain('another "name" or another "plural"');
    // One resource whose plural is its name meets itself.
    expect(
      refusal(order([field("title", text)], { plural: "Order" })).map((one) => one.code),
    ).toEqual(["graphql/name-taken"]);
  });

  it("holds a name to ask by only for a handler the resource has", () => {
    // Equipment is its own plural. With a list and no read there is one field
    // called `equipment` and not two, so nothing meets.
    const equipment = (operations?: readonly Operation[]): readonly Resource[] =>
      resourcesOf({
        name: "Equipment",
        fields: [field("title", text)],
        options: { plural: "Equipment", ...(operations === undefined ? {} : { operations }) },
      });

    expect(
      written(equipment(["list", "create"])).schema.query.map((one) => [one.name, one.operation]),
    ).toEqual([["equipment", "list"]]);
    expect(
      written(equipment(["read", "update"])).schema.query.map((one) => [one.name, one.operation]),
    ).toEqual([["equipment", "read"]]);
    // With both it meets itself, as it did.
    expect(refusal(equipment()).map((one) => one.code)).toEqual(["graphql/name-taken"]);
    expect(refusal(equipment(["list", "read"])).map((one) => one.code)).toEqual([
      "graphql/name-taken",
    ]);

    // Two resources: messages listed as `thread`, beside threads that are only listed.
    const two = (operations: readonly Operation[]): readonly Resource[] =>
      resourcesOf(
        { name: "Thread", fields: [field("subject", text)], options: { operations } },
        {
          name: "Message",
          fields: [field("body", text)],
          options: { plural: "Thread", operations: ["list"] },
        },
      );

    expect(written(two(["list"])).schema.query.map((one) => one.name)).toEqual([
      "threads",
      "thread",
    ]);
    // The day a thread can be read, one record of it is asked for by that name.
    expect(refusal(two(["list", "read"]))[0]?.message).toContain(
      'two fields called "thread" to ask for: one record of "Thread" and the list of "Message"',
    );
  });

  it("says why there is nothing to ask for: nothing reads, or everything that reads is left out", () => {
    const unread = refusal(order([field("title", text)], { operations: ["create", "delete"] }));

    expect(unread[0]?.message).toContain('no resource in it has a "read" or a "list"');
    expect(unread[0]?.message).toContain("Give a resource one of the two");

    // Every operation, and not one field GraphQL can say. Telling this
    // project to give a resource a "read" would send its author nowhere.
    const unsaid = refusal(order([field("a-b", text)], { key: "a-b" }));

    expect(codes(unsaid)).toEqual([
      ["graphql/nothing-to-ask", ""],
      ["graphql/resource-left-out", ""],
      ["graphql/field-left-out", "a-b"],
    ]);
    expect(unsaid[0]?.severity).toBe("error");
    expect(unsaid[0]?.message).not.toContain("no resource in it has");
    expect(unsaid[0]?.message).not.toContain("Give a resource one of the two");
    expect(unsaid[0]?.message).toContain(
      'every resource in it with a "read" or a "list" among its operations is left out',
    );
    expect(unsaid[0]?.message).toContain("Rename a field");

    // One that reads and is left out, beside one that does not read.
    const beside = refusal(
      resourcesOf(
        { name: "Odd", fields: [field("a-b", text)], options: { key: "a-b" } },
        { name: "Order", fields: [field("title", text)], options: { operations: ["create"] } },
      ),
    );

    expect(beside[0]?.message).not.toContain("no resource in it has");
  });

  it("refuses a project with nothing to ask for", () => {
    const said = refusal(order([field("title", text)], { operations: ["create", "delete"] }));

    expect(said.map((one) => [one.severity, one.code])).toEqual([
      ["error", "graphql/nothing-to-ask"],
    ]);
    expect(refusal([]).map((one) => one.code)).toEqual(["graphql/nothing-to-ask"]);
  });
});

describe("what a schema says of itself is a string of the document", () => {
  // Put together from its parts so that no tool between an editor and this
  // file can take the text of an escape for the character it names.
  const BACKSLASH = "\\";
  const unit = (code: number): string => String.fromCharCode(code);

  it("is written between quotes on one line, whatever it holds", () => {
    expect(graphString('He said "hi".')).toBe(`"He said ${BACKSLASH}"hi${BACKSLASH}"."`);
    expect(graphString(`a ${BACKSLASH} b`)).toBe(`"a ${BACKSLASH}${BACKSLASH} b"`);
    expect(graphString("one\ntwo\rthree\tfour")).toBe(
      `"one${BACKSLASH}ntwo${BACKSLASH}rthree${BACKSLASH}tfour"`,
    );
    expect(graphString('""" } type Hack { a: Int } """')).toBe(
      `"${BACKSLASH}"${BACKSLASH}"${BACKSLASH}" } type Hack { a: Int } ${BACKSLASH}"${BACKSLASH}"${BACKSLASH}""`,
    );
    // What nobody can see is written as its escape, as in every generated file.
    expect(graphString(`a${unit(0x200b)}b${unit(0)}c`)).toBe(
      `"a${BACKSLASH}u200bb${BACKSLASH}u0000c"`,
    );
    expect(graphString("café")).toBe('"café"');
  });

  it("takes out half of a surrogate pair, which GraphQL refuses even as an escape", () => {
    expect(graphString(`a${unit(0xd83d)}b`)).toBe('"ab"');
    expect(graphString(`a${unit(0xdca9)}b`)).toBe('"ab"');
    // A whole pair is a character, and stays.
    expect(graphString(`a${unit(0xd83d)}${unit(0xdca9)}b`)).toBe(
      `"a${unit(0xd83d)}${unit(0xdca9)}b"`,
    );
  });

  it("keeps a description that tries to end its string inside it", () => {
    const hostile = '" } type Injected { a: Int } "';
    const { text: document, schema } = written(
      resourcesOf({
        name: "Order",
        fields: [field("title", text, { description: hostile })],
      }).map((resource) => ({ ...resource, description: hostile })),
    );

    expect(schema.definitions.map((one) => one.name)).not.toContain("Injected");
    expect(document.split("\n").filter((line) => line.startsWith("type "))).toEqual([
      "type Order {",
      "type OrderPage {",
      "type Query {",
    ]);
    expect(document).toContain(`${graphString(hostile)}\ntype Order {`);
    expect(document).toContain(`  ${graphString(hostile)}\n  title: String!`);
  });
});

describe("a name GraphQL can say", () => {
  it("is letters, digits and underscores, with no digit and no two underscores first", () => {
    expect(["a", "A1", "_a", "a_b", "_", "_1"].filter((name) => !isGraphName(name))).toEqual([]);
    expect(
      ["", "1a", "a-b", "a.b", "a b", "__a", "__", "naïve", "a$", "*"].filter(isGraphName),
    ).toEqual([]);
  });
});

describe("what a resource is written by", () => {
  const WRITES: ResourceOptions = { operations: ["read", "create", "update", "delete"] };
  const union: FieldShape = { kind: "union", variants: [text, whole] };
  /** The fields of `Mutation` a schema has, by name. */
  const mutations = (made: Written): readonly string[] =>
    made.schema.mutation.map((one) => one.name);

  it("is one field of Mutation for each write its handlers take, and none for one it lacks", () => {
    const of = (...operations: readonly Operation[]) =>
      written(
        order([field("title", text)], { operations: ["read", ...operations] }),
      ).schema.mutation.map((one) => [one.name, one.operation]);

    expect(of("create", "update", "delete")).toEqual([
      ["createOrder", "create"],
      ["replaceOrder", "update"],
      ["reviseOrder", "revise"],
      ["deleteOrder", "remove"],
    ]);
    expect(of("create")).toEqual([["createOrder", "create"]]);
    expect(of("update")).toEqual([
      ["replaceOrder", "update"],
      ["reviseOrder", "revise"],
    ]);
    expect(of("delete")).toEqual([["deleteOrder", "remove"]]);
  });

  it("answers the record, or yes for a delete, and each may be null", () => {
    const made = written(order([field("title", text)], WRITES));

    expect(made.schema.mutation.map((one) => one.type)).toEqual([
      { kind: "named", name: "Order", required: false },
      { kind: "named", name: "Order", required: false },
      { kind: "named", name: "Order", required: false },
      { kind: "named", name: "Boolean", required: false },
    ]);
    expect(
      made.schema.mutation.map((one) => one.arguments.map((argument) => argument.name)),
    ).toEqual([
      ["input"],
      ["id", "input", "ifMatch"],
      ["id", "input", "ifMatch"],
      ["id", "ifMatch"],
    ]);
  });

  it("takes what a write accepts: every field a body has, required as a body is held to it", () => {
    const { text: document, said } = written(
      order(
        [
          field("title", text),
          field("note", text, { optional: true }),
          field("due", { kind: "date", time: false, encoding: "iso-string" }, { nullable: true }),
          field("state", choice("open", "closed")),
          field("lines", listOf(group(within(["lines", "*", "price"], whole)))),
          field(
            "placedAt",
            { kind: "date", time: true, encoding: "iso-string" },
            { readOnly: true },
          ),
        ],
        WRITES,
      ),
    );

    expect(said).toEqual([]);
    // The server's own fields are in the type and in neither input.
    expect(definition(document, "input OrderInput")).toBe(
      `"A whole order, as it is sent. What each field may hold is checked when it is written, as the routes check it."
input OrderInput {
  title: String!
  note: String
  "Has to be sent, and may be null."
  due: Date
  state: OrderState!
  lines: [OrderLineInput!]!
}`,
    );
    expect(definition(document, "input OrderChanges")).toBe(
      `"What to change of an order. A field left out is kept, and one sent as null is blanked. A nested value is replaced whole."
input OrderChanges {
  title: String
  note: String
  due: Date
  state: OrderState
  lines: [OrderLineInput!]
}`,
    );
    // A nested value is one input, whichever of the two it is sent in.
    expect(definition(document, "input OrderLineInput")).toBe(`input OrderLineInput {
  "A whole number."
  price: Float!
}`);
  });

  it("leaves a field it cannot say out of both inputs, and says which a replace takes away", () => {
    const made = written(
      order([field("title", text), field("either", union, { optional: true })], WRITES),
    );

    // Said once, where it was left out of the type.
    expect(codes(made.said)).toEqual([["graphql/field-left-out", "either"]]);
    expect(definition(made.text, "input OrderInput")).not.toContain("either");
    expect(definition(made.text, "input OrderChanges")).not.toContain("either");
    expect(made.schema.mutation.find((one) => one.name === "replaceOrder")?.description).toContain(
      "and so is what the record held in `either`, which this schema cannot say: `reviseOrder` keeps",
    );
  });

  it("has no mutation that could never succeed: one that has to be sent what cannot be said", () => {
    const made = written(order([field("title", text), field("either", union)], WRITES));

    // A revise is sent only what changes, so it asks for no such field.
    expect(mutations(made)).toEqual(["reviseOrder", "deleteOrder"]);
    expect(made.text).not.toMatch(/^input OrderInput\b/m);
    expect(made.said.map((one) => one.message)).toEqual([
      expect.stringContaining('"either" of Order'),
      expect.stringContaining(
        'no mutation to create Order: it has to be sent "either", which the schema cannot say',
      ),
      expect.stringContaining('no mutation to replace Order: it has to be sent "either"'),
    ]);
  });

  it("leaves a nested value out of the inputs where something in it has to be sent and cannot be", () => {
    const nested = (optional: boolean) =>
      written(
        order(
          [
            field("title", text),
            field("ship", group(within(["ship", "to"], text), within(["ship", "either"], union)), {
              optional,
            }),
          ],
          WRITES,
        ),
      );
    const made = nested(true);

    // Read all the same, less the field: what is held can be shown.
    expect(definition(made.text, "type OrderShip")).toContain("to: String");
    expect(definition(made.text, "input OrderInput")).not.toContain("ship");
    expect(codes(made.said)).toEqual([
      ["graphql/field-left-out", "ship.either"],
      ["graphql/input-left-out", "ship"],
    ]);
    expect(mutations(made)).toHaveLength(4);
    // And where the record cannot be without it, neither can a whole one be sent.
    expect(mutations(nested(false))).toEqual(["reviseOrder", "deleteOrder"]);
  });

  it("has no mutation that takes an input where no field can be sent", () => {
    const made = written(
      order([field("placedBy", text, { readOnly: true, caller: "creator" })], {
        operations: ["read", "create", "update", "delete"],
      }),
    );

    expect(mutations(made)).toEqual(["deleteOrder"]);
    expect(codes(made.said).map(([code]) => code)).toEqual([
      "graphql/mutation-left-out",
      "graphql/mutation-left-out",
      "graphql/mutation-left-out",
    ]);
  });

  it("takes no name from what is read: an input that would is left out, and the run goes on", () => {
    // `OrderInput` is the type of the field `input` already.
    const made = written(
      order([field("title", text), field("input", group(within(["input", "a"], text)))], WRITES),
    );

    expect(definition(made.text, "type OrderInput")).toBe("type OrderInput {\n  a: String\n}");
    expect(made.text).not.toMatch(/^input OrderInput\b/m);
    expect(mutations(made)).toEqual(["reviseOrder", "deleteOrder"]);
    expect(made.said.map((one) => one.message)).toEqual([
      expect.stringContaining('its input would be called "OrderInput", a name the schema has'),
      expect.stringContaining('its input would be called "OrderInput", a name the schema has'),
    ]);
  });

  it("leaves a nested value out where its input would take the name of a type that is read", () => {
    // `ship.input` is read as an OrderShipInput, which `ship` would be sent as.
    const made = written(
      order(
        [
          field("title", text),
          field(
            "ship",
            group(within(["ship", "input"], group(within(["ship", "input", "a"], text)))),
            {
              optional: true,
            },
          ),
        ],
        WRITES,
      ),
    );

    expect(definition(made.text, "type OrderShipInput")).toContain("a: String");
    expect(made.text).not.toMatch(/^input OrderShipInput\b/m);
    expect(definition(made.text, "input OrderInput")).not.toContain("ship");
    expect(codes(made.said)).toEqual([["graphql/input-left-out", "ship"]]);
    expect(mutations(made)).toHaveLength(4);
  });

  it("answers a record's version beside its fields where something can be held to one", () => {
    const of = (...operations: readonly Operation[]) =>
      written(order([field("title", text)], { operations: ["read", ...operations] }));

    expect(definition(of("update").text, "type Order")).toContain("\n  etag: String!\n}");
    expect(of("delete").schema.versions).toEqual([{ type: "Order", name: "etag" }]);
    // Nothing to hold to a version: a field nobody could use.
    expect(of("create").schema.versions).toEqual([]);
    expect(of("create").text).not.toContain("etag");
  });

  it("leaves a record its own field called etag, and says where the version is then", () => {
    const made = written(order([field("etag", text)], WRITES));

    expect(definition(made.text, "type Order")).toBe("type Order {\n  id: ID!\n  etag: String!\n}");
    expect(made.schema.versions).toEqual([]);
    expect(codes(made.said)).toEqual([["graphql/version-unnamed", ""]]);
    expect(made.text).toContain("which is what a record's `ETag` on the routes said");
  });

  it("says that the key of a body names nothing, where a body has one", () => {
    const made = written(
      order([field("code", text), field("title", text)], { ...WRITES, key: "code" }),
    );

    expect(definition(made.text, "input OrderInput")).toContain("code: ID!");
    expect(made.schema.mutation.find((one) => one.name === "replaceOrder")?.description).toContain(
      "The record written is the one `id` names, whatever `code` the input holds.",
    );
  });
});

describe("the schema of a federated subgraph", () => {
  const joined = (resources: readonly Resource[]): Written => {
    const outcome = graphSchemaOf(resources, { subgraph: true });

    if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

    return {
      schema: outcome.value,
      text: graphSchemaText(outcome.value),
      said: outcome.diagnostics,
    };
  };
  const LINK =
    'extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])';
  const resources = resourcesOf(
    { name: "Badge", fields: [field("code", text)], options: { key: "code" } },
    { name: "Thread", fields: [field("subject", text)] },
    { name: "Message", fields: [field("body", text)], options: { operations: ["list"] } },
  );

  it("says which version it is written to, and the key of each type with a read, by its own name", () => {
    const { schema, text: document, said } = joined(resources);

    expect(document.startsWith(`${LINK}\n\n`)).toBe(true);
    expect(document.match(/^type .*$/gm)).toEqual([
      'type Badge @key(fields: "code") {',
      "type BadgePage {",
      'type Thread @key(fields: "id") {',
      "type ThreadPage {",
      // Listed and never read: nothing could answer for it by its key.
      "type Message {",
      "type MessagePage {",
      "type Query {",
    ]);
    expect(schema.subgraph).toEqual({
      entities: [
        { resource: "Badge", key: "code" },
        { resource: "Thread", key: "id" },
      ],
    });
    expect(said).toEqual([]);
  });

  it("holds nothing of what the specification adds, which is a text of its own", () => {
    const { schema, text: document } = joined(resources);
    const added = graphFederationText(schema);

    expect(document).not.toMatch(/_Any|_Entity|_Service|directive @/);
    expect(added).toContain("\nunion _Entity = Badge | Thread\n");
    expect(added).toContain("_entities(representations: [_Any!]!): [_Entity]!");
    expect(added).toContain("_service: _Service!");
    expect(added).toContain("directive @key(");
    expect(added).toMatch(/[^\n]\n$/);
  });

  it("defines no union of nothing where nothing can be read by its key", () => {
    const {
      schema,
      text: document,
      said,
    } = joined(order([field("title", text)], { operations: ["list"] }));
    const added = graphFederationText(schema);

    expect(schema.subgraph).toEqual({ entities: [] });
    expect(document.startsWith(LINK)).toBe(true);
    expect(added).toContain("_service: _Service!");
    expect(added).not.toMatch(/_Any|_Entity|_entities|@key/);
    expect(said).toEqual([]);
  });

  it("says so where a key is no name GraphQL has, which a gateway could not ask by", () => {
    const made = joined(
      order([field("a-b", text), field("title", text)], { key: "a-b", operations: ["read"] }),
    );

    expect(made.schema.subgraph).toEqual({ entities: [] });
    expect(made.text).toContain("type Order {");
    expect(codes(made.said)).toContainEqual(["graphql/entity-unkeyed", "a-b"]);
    expect(made.said.find((one) => one.code === "graphql/entity-unkeyed")?.message).toContain(
      'its key is "a-b"',
    );
  });

  it("leaves the schema of any other project what it was, with nothing to add to it", () => {
    const { schema, text: document, said } = written(resources);

    expect("subgraph" in schema).toBe(false);
    expect(document).not.toContain("@");
    expect(graphFederationText(schema)).toBe("");
    expect(codes(said)).toEqual([]);
    expect(
      joined(resources)
        .text.replace(`${LINK}\n\n`, "")
        .replaceAll(/ @key\(fields: "\w+"\)/g, ""),
    ).toBe(document);
  });

  it("is refused where a resource has a name the specification keeps, and no other schema is", () => {
    const { schema } = joined(resources);
    const defined = [
      ...graphFederationText(schema).matchAll(/^(?:scalar|enum|type|union) (\w+)/gm),
    ].flatMap(([, name]) => (name === undefined ? [] : [name]));

    expect(defined.length).toBeGreaterThan(5);
    defined.forEach((name) => {
      const named = resourcesOf({ name, fields: [field("title", text)] });
      const outcome = graphSchemaOf(named, { subgraph: true });

      expect([name, outcome.kind, codes(outcome.diagnostics)]).toEqual([
        name,
        "failed",
        [["graphql/name-taken", ""]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain(
        "the specification of a federated subgraph",
      );
      expect(graphSchemaOf(named).kind).toBe("ok");
    });
  });
});
