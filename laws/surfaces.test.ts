import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { FieldNode, FieldShape } from "@formationjs/core";
import { camelCase } from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { ProjectConfig } from "@formationjs/project";
import type { ApiFrameworkId } from "@formationjs/registry";
import type { Operation, Resource } from "@formationjs/resource";
import {
  GRAPH_NAMES,
  holdsNull,
  containsFields,
  cursorOrders,
  exampleOf,
  fieldName,
  filterFields,
  inputFields,
  rangeFields,
  resourceFromForm,
  sortFields,
  supports,
  targetFromForm,
} from "@formationjs/resource";
import type { GraphSchema } from "@formationjs/server-kit";
import { graphFederationText, graphSchemaOf, graphSchemaText } from "@formationjs/server-kit";
import * as graphqlPlugin from "prettier/plugins/graphql";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { generateProject } from "../packages/cli/src/project.js";
import type { Gen } from "./kit.js";
import { casesOf, derive, holds, oneOf, sometimes } from "./kit.js";
import type { JsonSchema } from "./schemas.js";
import { anySchema } from "./schemas.js";

/**
 * Surfaces: a project's resources said a second way, as a GraphQL schema.
 *
 * The routes are one surface over a project's handlers. A GraphQL schema is
 * to be another over the same handlers, and it is only safe as one if it
 * says what the handlers can be asked and nothing they cannot: every field
 * a record has or a word about why not, one field to ask by for every
 * handler that reads, one to write by for every handler that writes with an
 * input that takes what the write takes, and for a list the ways of narrowing and ordering it
 * that the routes have. A schema that offered more would be a promise
 * nothing keeps, and one that silently offered less would be a field
 * somebody finds missing in production.
 *
 * The tests beside the emitter hold that for the schemas somebody thought
 * of. This holds it for all of them, whatever the fields are called and
 * whichever operations a resource has, and holds first that the text is
 * GraphQL at all. For that nothing is run: what is read is the document, by
 * a parser that is not the emitter's own (Prettier's, which is the reference
 * parser of the language and is in this repository already as the
 * formatter).
 *
 * That parser reads grammar and nothing more. What a schema must also be to
 * be one (each name once, each type named a type there is, an input made
 * only of what can be sent) is checked here by hand, from what it read.
 *
 * The last part of the file is the schema served (`"graphql": "graph"`
 * beside Hono). There projects made at random are generated whole and run,
 * and every query is asked twice: of the graph, and of the routes. What the
 * graph answers each caller has to be what the routes answer them.
 */

// ---- Projects ---------------------------------------------------------------

/**
 * Fields a schema may have that the schema as GraphQL has something to say
 * about: a name an enum's value cannot have, two that would be narrowed by
 * an input of one name, two whose nested types would have one name, options
 * that are no names, a name that is no name, a name the language keeps.
 */
const AWKWARD: readonly (readonly [string, JsonSchema])[] = [
  ["null", { type: "string" }],
  ["true", { type: "boolean" }],
  ["a_b", { type: "string" }],
  ["aB", { type: "string" }],
  ["line", { type: "object", properties: { sku: { type: "string" } } }],
  [
    "lines",
    {
      type: "array",
      items: {
        type: "object",
        properties: {
          sku: { type: "string" },
          kind: { type: "string", enum: ["part", "labour"] },
          "unit-price": { type: "number" },
        },
      },
    },
  ],
  ["lineKind", { type: "string", enum: ["a", "b"] }],
  ["state", { type: "string", enum: ["in-progress", "done"] }],
  ["flag", { type: "string", enum: ["true", "false"] }],
  ["level", { enum: ["low", 2] }],
  ["stars", { type: "integer", enum: [1, 2, 3] }],
  ["page", { type: "object", properties: { n: { type: "integer" } } }],
  ["sortField", { type: "object", properties: { "a-b": { type: "string" } } }],
  ["__typename", { type: "string" }],
  ["_", { type: "object", properties: { n: { type: "integer" } } }],
  ["when", { type: "string", format: "date-time" }],
  ["day", { type: "string", format: "date" }],
  ["small", { type: "integer", minimum: 0, maximum: 100 }],
  ["wide", { type: "integer", minimum: 0 }],
  // What a write's input meets: a name its version would have, one its own
  // input would have, a value whose input would have that of another, and one
  // that has to hold what no schema can say.
  ["etag", { type: "string" }],
  ["input", { type: "object", properties: { n: { type: "integer" } } }],
  ["parcel", { type: "object", properties: { input: { type: "object", properties: { n: {} } } } }],
  [
    "strict",
    {
      type: "object",
      properties: { a: { type: "string" }, "b-c": { type: "string" } },
      required: ["a", "b-c"],
    },
  ],
];

// What the field that points at a thread may be called: the two a record's
// field is named from by dropping an ending, one with nothing before the
// ending, and names that are trouble as a GraphQL name or as a field's.
const POINTERS = ["threadId", "thread_id", "threadId", "Id", "in-thread", "client", "key"] as const;

const OPERATIONS: readonly [readonly string[] | undefined, ...(readonly string[] | undefined)[]] = [
  undefined,
  undefined,
  undefined,
  ["list", "read"],
  ["list", "create"],
  ["read", "create", "update", "delete"],
  // Nothing that reads: a resource the schema has nothing to ask of.
  ["create", "delete"],
];

type Stated = Readonly<{
  schema: JsonSchema;
  key?: string;
  plural?: string;
  operations?: readonly string[];
}>;

type Project = Readonly<{ api: ApiFrameworkId; thread: Stated; message: Stated }>;

/** A schema with these properties over its own, each required, under another title. */
const withFields = (schema: JsonSchema, title: string, fields: JsonSchema): JsonSchema => {
  const properties = Object.fromEntries(
    Object.entries((schema["properties"] ?? {}) as JsonSchema).filter(([name]) => name !== "id"),
  );
  const required = ((schema["required"] ?? []) as readonly string[]).filter(
    (name) => name !== "id" && !(name in fields),
  );

  return {
    ...schema,
    title,
    properties: { ...properties, ...fields },
    required: [...required, ...Object.keys(fields)],
  };
};

/** Some of the awkward fields, each kept about one time in five. */
const awkward: Gen<JsonSchema> = (seed, size) =>
  Object.fromEntries(AWKWARD.filter((_, at) => sometimes(20)(derive(seed, at), size)));

/**
 * Two resources, the second pointing at the first and sometimes at itself,
 * each with any fields at all, any set of operations, and now and then a
 * name or a plural that meets the other's.
 */
const anyProject: Gen<Project> = (seed, size) => {
  const pick = <T>(values: readonly [T, ...T[]], part: number): T =>
    oneOf(values)(derive(seed, part), size);
  // A thread known by a code its client chooses, about one time in four:
  // then what points at it holds text and not a uuid.
  const coded = sometimes(25)(derive(seed, 1), size);
  const pointer = pick(POINTERS, 2);
  const pointing: JsonSchema = coded
    ? { type: "string", maxLength: 40, "x-formation-references": "Thread" }
    : { type: "string", format: "uuid", "x-formation-references": "Thread" };
  // Now and then a project nothing can be asked of: neither resource reads.
  const unread = sometimes(8)(derive(seed, 15), size);
  const threadOperations = unread ? ["create", "update"] : pick(OPERATIONS, 3);
  const messageOperations = unread ? ["create", "delete"] : pick(OPERATIONS, 4);
  // Now and then a plural that is asked for as one thread is.
  const messagePlural = sometimes(10)(derive(seed, 5), size) ? "Thread" : undefined;
  // Now and then a name that is one of the thread's own, or the language's.
  const messageTitle = sometimes(15)(derive(seed, 10), size)
    ? pick(["ThreadPage", "Query", "ThreadSortField"], 16)
    : "Message";
  // The names the record a pointer is followed to would have, with a field
  // of the message's own in the way of the first, or of both.
  const inTheWay = pick(["none", "none", "none", "first", "first", "both", "both"] as const, 12);
  const first = /^(.+?)(?:Id|_id)$/.exec(pointer)?.[1];

  return {
    api: pick(["hono", "express", "fastify"], 6),
    thread: {
      schema: withFields(anySchema(derive(seed, 7), size), "Thread", {
        ...awkward(derive(seed, 8), size),
        ...(coded ? { code: { type: "string", maxLength: 40 } } : {}),
      }),
      ...(coded ? { key: "code" } : {}),
      ...(threadOperations === undefined ? {} : { operations: threadOperations }),
    },
    message: {
      schema: withFields(anySchema(derive(seed, 9), size), messageTitle, {
        ...awkward(derive(seed, 11), size),
        [pointer]: pointing,
        ...(inTheWay === "none" ? {} : { [first ?? `${pointer}Record`]: { type: "string" } }),
        ...(inTheWay === "both" ? { [`${pointer}Record`]: { type: "string" } } : {}),
        // A message that answers another: a field that points at its own resource.
        ...(sometimes(40)(derive(seed, 14), size)
          ? {
              replyTo: {
                type: ["string", "null"],
                format: "uuid",
                "x-formation-references": messageTitle,
              },
            }
          : {}),
      }),
      ...(messagePlural === undefined ? {} : { plural: messagePlural }),
      ...(messageOperations === undefined ? {} : { operations: messageOperations }),
    },
  };
};

/**
 * A project's resources, as a run derives them: each told what the others
 * are. Those of its schemas that no resource can be made from are not here,
 * as they are in no project.
 */
const resourcesOf = (project: Pick<Project, "thread" | "message">): readonly Resource[] => {
  const read = [project.thread, project.message].flatMap((stated) => {
    const form = fromJsonSchema(stated.schema);
    const options = {
      ...(stated.key === undefined ? {} : { key: stated.key }),
      ...(stated.plural === undefined ? {} : { plural: stated.plural }),
      ...(stated.operations === undefined
        ? {}
        : { operations: stated.operations as readonly Operation[] }),
    };

    return form.kind === "ok" ? [{ form: form.value, options }] : [];
  });
  const others = read.flatMap(({ form, options }) => targetFromForm(form, options));

  return read.flatMap(({ form, options }) => {
    const resource = resourceFromForm(form, { ...options, others });

    return resource.kind === "ok" ? [resource.value] : [];
  });
};

type Written = Readonly<{ resources: readonly Resource[]; schema: GraphSchema; text: string }>;

/** A project's schema and its text, or nothing where the project has none. */
const written = (resources: readonly Resource[]): Written | undefined => {
  const outcome = graphSchemaOf(resources);

  return outcome.kind === "ok"
    ? { resources, schema: outcome.value, text: graphSchemaText(outcome.value) }
    : undefined;
};

// ---- A document, read --------------------------------------------------------

/** A field of a type or an input, an argument, as the document says it. */
type Member = Readonly<{
  name: string;
  /** Its type as written: `[Thread!]!`. */
  type: string;
  /** The type it names, under any list and any `!`. */
  of: string;
  description?: string;
  /** A default, as text. */
  fallback?: string;
  arguments: readonly Member[];
}>;

type Definition = Readonly<{
  /** The kind the parser gave it: `ObjectTypeDefinition` and the rest. */
  kind: string;
  name: string;
  description?: string;
  members: readonly Member[];
  values: readonly string[];
}>;

type Read =
  | Readonly<{ kind: "read"; definitions: readonly Definition[] }>
  | Readonly<{ kind: "refused"; why: string }>;

type Node = Readonly<Record<string, unknown>>;

const nodes = (value: unknown): readonly Node[] => (Array.isArray(value) ? value : []);
const valueOf = (node: unknown): string | undefined => {
  const value = (node as Node | undefined)?.["value"];

  return value === undefined ? undefined : String(value);
};

const typeText = (node: Node): string => {
  // A subset on purpose: the three kinds of type a document has.
  switch (node["kind"]) {
    case "NonNullType":
      return `${typeText(node["type"] as Node)}!`;
    case "ListType":
      return `[${typeText(node["type"] as Node)}]`;
    default:
      return valueOf(node["name"]) ?? "";
  }
};

const memberOf = (node: Node): Member => {
  const type = typeText(node["type"] as Node);
  const description = valueOf(node["description"]);
  const fallback = valueOf(node["defaultValue"]);

  return {
    name: valueOf(node["name"]) ?? "",
    type,
    of: type.replace(/[[\]!]/g, ""),
    ...(description === undefined ? {} : { description }),
    ...(fallback === undefined ? {} : { fallback }),
    arguments: nodes(node["arguments"]).map(memberOf),
  };
};

const parser = (
  graphqlPlugin as unknown as Readonly<{
    parsers: Readonly<{ graphql: Readonly<{ parse: (text: string, options: object) => Node }> }>;
  }>
).parsers.graphql;

/** A document as its definitions, or why it is not GraphQL. */
const read = (text: string): Read => {
  try {
    return {
      kind: "read",
      definitions: nodes(parser.parse(text, {})["definitions"]).map((node) => {
        const description = valueOf(node["description"]);

        return {
          kind: String(node["kind"]),
          name: valueOf(node["name"]) ?? "",
          ...(description === undefined ? {} : { description }),
          members: nodes(node["fields"]).map(memberOf),
          values: nodes(node["values"]).map((value) => valueOf(value["name"]) ?? ""),
        };
      }),
    };
  } catch (cause) {
    return { kind: "refused", why: String(cause instanceof Error ? cause.message : cause) };
  }
};

const definitionsOf = (text: string): readonly Definition[] => {
  const document = read(text);

  return document.kind === "read" ? document.definitions : [];
};

/**
 * What a claim has against a document, asked of its definitions. A document
 * that cannot be read is at fault whatever the claim: a claim held against
 * no definitions would find nothing wrong with anything.
 */
const against = (
  text: string,
  claim: (definitions: readonly Definition[]) => readonly string[],
): readonly string[] => {
  const document = read(text);

  return document.kind === "read" ? claim(document.definitions) : [`not GraphQL: ${document.why}`];
};

const TYPE = "ObjectTypeDefinition";
const INPUT = "InputObjectTypeDefinition";
const ENUM = "EnumTypeDefinition";
const SCALAR = "ScalarTypeDefinition";

/** The scalars every schema has without declaring them. */
const BUILT_IN = ["ID", "String", "Boolean", "Int", "Float"];

// A name as GraphQL's own grammar has it, with the two underscores it keeps.
// Written here and not borrowed from the emitter, which is what is on trial.
const sayable = (name: string): boolean =>
  /^[_A-Za-z][_0-9A-Za-z]*$/.test(name) && !name.startsWith("__");

const repeated = (names: readonly string[]): readonly string[] => [
  ...new Set(names.filter((name, at) => names.indexOf(name) !== at)),
];

// What nobody can see, which a generated file writes as an escape: the
// control characters but a line's end, and the marks that take no room or
// turn the text round.
const UNSEEN =
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/u;

// ---- The claims, each as what is wrong ----------------------------------------

/**
 * What is wrong with a document as a GraphQL schema: its
 * grammar, then every rule a parser of grammar does not hold.
 */
const documentFaults = (text: string): readonly string[] => {
  const document = read(text);

  if (document.kind === "refused") return [`not GraphQL: ${document.why}`];

  const { definitions } = document;
  const kindOf = (name: string): string | undefined =>
    BUILT_IN.includes(name) ? SCALAR : definitions.find((one) => one.name === name)?.kind;
  const names = definitions.map((one) => one.name);

  return [
    ...(UNSEEN.test(text) ? ["holds a character nobody can see, written as itself"] : []),
    ...(text.endsWith("\n") && !text.endsWith("\n\n") ? [] : ["does not end in one line's end"]),
    ...definitions
      .filter((one) => ![TYPE, INPUT, ENUM, SCALAR].includes(one.kind))
      .map((one) => `holds a ${one.kind}, which this schema has no use for`),
    ...repeated(names).map((name) => `defines "${name}" twice`),
    ...names
      .filter((name) => BUILT_IN.includes(name))
      .map((name) => `defines "${name}", which every schema has already`),
    ...names
      .filter((name) => name === "Subscription")
      .map((name) => `defines "${name}": nothing is followed over this schema`),
    // A type with no field is none, and a project nothing can be written in
    // has no `Mutation` at all.
    ...definitions
      .filter((one) => (one.kind === TYPE || one.kind === INPUT) && one.members.length === 0)
      .map((one) => `defines "${one.name}" with nothing in it`),
    ...(definitions.some((one) => one.name === "Query" && one.kind === TYPE)
      ? []
      : ["has no Query type"]),
    ...definitions.flatMap((one) => [
      ...[
        one.name,
        ...one.values,
        ...one.members.flatMap((member) => [
          member.name,
          ...member.arguments.map((argument) => argument.name),
        ]),
      ]
        .filter((name) => !sayable(name))
        .map((name) => `"${one.name}" holds the name "${name}", which is no GraphQL name`),
      ...repeated(one.members.map((member) => member.name)).map(
        (name) => `"${one.name}" has two fields called "${name}"`,
      ),
      // A value called true, false or null is the parser's to refuse.
      ...repeated(one.values).map((name) => `"${one.name}" has two values called "${name}"`),
      ...one.members.flatMap((member) => [
        ...repeated(member.arguments.map((argument) => argument.name)).map(
          (name) => `"${one.name}.${member.name}" has two arguments called "${name}"`,
        ),
        // Each type a field or an argument names is one there is, and one of
        // a kind that may stand there: what is sent is made of inputs, and
        // what is answered is not.
        ...[
          { at: `${one.name}.${member.name}`, of: member.of, sent: one.kind === INPUT },
          ...member.arguments.map((argument) => ({
            at: `${one.name}.${member.name}(${argument.name})`,
            of: argument.of,
            sent: true,
          })),
        ].flatMap(({ at, of, sent }) => {
          const kind = kindOf(of);

          return kind === undefined
            ? [`"${at}" names "${of}", which is not defined`]
            : kind === (sent ? TYPE : INPUT)
              ? [
                  `"${at}" names "${of}", which cannot stand ${sent ? "in what is sent" : "in an answer"}`,
                ]
              : [];
        }),
      ]),
    ]),
  ];
};

const leftOutWhole = (schema: GraphSchema, resource: Resource): boolean =>
  schema.omissions.some((one) => one.kind === "resource" && one.resource === resource.name);

/** The resources a document has a type for, each with that type. */
const typed = (
  { resources, schema }: Pick<Written, "resources" | "schema">,
  definitions: readonly Definition[],
): readonly Readonly<{ resource: Resource; type: Definition }>[] =>
  resources.flatMap((resource) => {
    const type = definitions.find((one) => one.name === resource.name && one.kind === TYPE);

    return type === undefined || leftOutWhole(schema, resource) ? [] : [{ resource, type }];
  });

/** A field of a record, with the names that lead to it through the types of a document. */
type Placed = Readonly<{ field: FieldNode; names: readonly string[] }>;

/**
 * Every field of a record, however deep, each with the names that lead to
 * it: its own after those of the fields it is inside. Walked from the shapes
 * and not read off a field's path, where a list's items and a property
 * somebody called `*` are written alike.
 */
const placed = (fields: readonly FieldNode[], trail: readonly string[] = []): readonly Placed[] =>
  fields.flatMap((field) => {
    const names = [...trail, fieldName(field)];

    return [{ field, names }, ...inside(field.shape, names)];
  });

const inside = (shape: FieldShape, names: readonly string[]): readonly Placed[] => {
  // A subset on purpose: the three shapes that hold fields.
  switch (shape.kind) {
    case "object":
      return placed(shape.fields, names);
    case "array":
      return inside(shape.of, names);
    case "union":
      return shape.variants.flatMap((variant) => inside(variant, names));
    default:
      return [];
  }
};

/** The field of a type that names lead to, through nested types and lists, if it is there. */
const memberAt = (
  definitions: readonly Definition[],
  type: Definition,
  names: readonly string[],
): Member | undefined => {
  const [first, ...rest] = names;
  const member = type.members.find((one) => one.name === first);
  const inner = definitions.find((one) => one.name === member?.of);

  return member === undefined || rest.length === 0
    ? member
    : inner === undefined
      ? undefined
      : memberAt(definitions, inner, rest);
};

const under = (path: readonly string[], whole: readonly string[]): boolean =>
  path.length <= whole.length && path.every((segment, at) => segment === whole[at]);

/**
 * Every field is in the schema or reported, and never both: every field of
 * every resource, however deep. And a record's type holds nothing else, but
 * its key and the records its own fields point at.
 */
const fieldFaults = (made: Written, text: string): readonly string[] =>
  against(text, (definitions) => fieldsAgainst(made, definitions));

const fieldsAgainst = (made: Written, definitions: readonly Definition[]): readonly string[] => {
  const { resources, schema } = made;

  return resources.flatMap((resource) => {
    const type = definitions.find((one) => one.name === resource.name && one.kind === TYPE);

    if (leftOutWhole(schema, resource)) {
      return type === undefined ? [] : [`${resource.name} is said to be left out, and has a type`];
    }
    if (type === undefined) {
      return [`${resource.name} has no type, and is not said to be left out`];
    }

    const reported = schema.omissions.flatMap((one) =>
      one.kind === "field" && one.resource === resource.name ? [one.path] : [],
    );
    const fields = placed(resource.fields);
    const own = [resource.key.name, ...resource.fields.map(fieldName)];
    // What is followed: a reference whose key is in the type, to a resource
    // that has a type and can be read.
    const followable = resource.references.filter(
      (reference) =>
        type.members.some((member) => member.name === reference.field) &&
        typed(made, definitions).some(
          (other) => other.resource.name === reference.to.name && supports(other.resource, "read"),
        ),
    );
    const version = schema.versions.find((one) => one.type === resource.name)?.name;
    const follows = type.members.filter(
      (member) => !own.includes(member.name) && member.name !== version,
    );
    const unnamed = schema.omissions.filter(
      (one) => one.kind === "reference" && one.resource === resource.name,
    );

    return [
      ...fields.flatMap(({ field, names }) => {
        const there = memberAt(definitions, type, names) !== undefined;
        const said = reported.some((path) => under(path, field.path));
        const name = `"${field.path.join(".")}" of ${resource.name}`;

        return there && said
          ? [`${name} is in the schema, and is said to be left out`]
          : !there && !said
            ? [`${name} is not in the schema, and nothing says so`]
            : [];
      }),
      ...reported
        .filter((path) => !fields.some(({ field }) => field.path.join("\n") === path.join("\n")))
        .map(
          (path) =>
            `"${path.join(".")}" of ${resource.name} is said to be left out, and is no field`,
        ),
      ...(resource.key.origin === "added" &&
      sayable(resource.key.name) &&
      !type.members.some((member) => member.name === resource.key.name)
        ? [`${resource.name} has no field for its key`]
        : []),
      ...follows
        .filter(
          (member) =>
            member.type !== member.of ||
            !followable.some((reference) => reference.to.name === member.of),
        )
        .map((member) => `"${member.name}" of ${resource.name} is no field of the record's`),
      ...(follows.length + unnamed.length === followable.length
        ? []
        : [
            `${resource.name} points at ${followable.length} records it could give, and gives ${follows.length} and reports ${unnamed.length}`,
          ]),
    ];
  });
};

/**
 * Each handler that reads has exactly one field of `Query`, and an operation
 * left out has none: one record by the resource's name, a list by its plural.
 */
const rootFaults = (made: Written, text: string): readonly string[] =>
  against(text, (definitions) => rootsAgainst(made, definitions));

const rootsAgainst = (made: Written, definitions: readonly Definition[]): readonly string[] => {
  const query = definitions.find((one) => one.name === "Query")?.members ?? [];
  const expected = typed(made, definitions).flatMap(({ resource }) => [
    ...(supports(resource, "read")
      ? [{ name: camelCase(resource.name), type: resource.name, asked: "id: ID!" }]
      : []),
    ...(supports(resource, "list")
      ? [{ name: camelCase(resource.plural), type: `${resource.name}Page`, asked: undefined }]
      : []),
  ]);

  return [
    ...expected.flatMap(({ name, type, asked }) => {
      const fields = query.filter((member) => member.name === name);
      const [field] = fields;

      return fields.length !== 1 || field === undefined
        ? [`Query has ${fields.length} fields called "${name}", and one handler`]
        : [
            // Nullable: one refusal blanks its own field, not the ones beside it.
            ...(field.type === type ? [] : [`Query.${name} is ${field.type}, not ${type}`]),
            ...(asked === undefined ||
            field.arguments.map((one) => `${one.name}: ${one.type}`).join(", ") === asked
              ? []
              : [`Query.${name} is not asked by (${asked})`]),
          ];
    }),
    ...query
      .filter((member) => !expected.some((one) => one.name === member.name))
      .map((member) => `Query.${member.name} is a field no handler answers`),
  ];
};

/** The writes a resource's handlers take, each with the name of its field of `Mutation` and what it is asked by. */
const writesTaken = (
  resource: Resource,
): readonly Readonly<{ operation: string; name: string; type: string; asked: string }>[] => {
  const { name } = resource;

  return [
    ...(supports(resource, "create")
      ? [
          {
            operation: "create",
            name: `create${name}`,
            type: name,
            asked: `input: ${name}Input!`,
          },
        ]
      : []),
    ...(supports(resource, "update")
      ? [
          {
            operation: "update",
            name: `replace${name}`,
            type: name,
            asked: `id: ID!, input: ${name}Input!, ifMatch: String`,
          },
          {
            operation: "revise",
            name: `revise${name}`,
            type: name,
            asked: `id: ID!, input: ${name}Changes!, ifMatch: String`,
          },
        ]
      : []),
    ...(supports(resource, "delete")
      ? [
          {
            operation: "remove",
            name: `delete${name}`,
            type: "Boolean",
            asked: "id: ID!, ifMatch: String",
          },
        ]
      : []),
  ];
};

/**
 * Each handler that writes has exactly one field of `Mutation` or is reported,
 * and never both. Every field a write accepts, however deep, is in the input
 * or reported, the inputs hold nothing else, and a field has to be sent
 * exactly where the write has to be sent it. A write that has to be sent what
 * its input cannot hold is not offered. And a record's version can be read
 * exactly where a write can be held to one, or that is reported.
 */
const writeFaults = (made: Written, text: string): readonly string[] =>
  against(text, (definitions) => writesAgainst(made, definitions));

const writesAgainst = (made: Written, definitions: readonly Definition[]): readonly string[] => {
  const { schema } = made;
  const mutation = definitions.find((one) => one.name === "Mutation")?.members ?? [];
  const resources = typed(made, definitions);
  const taken = resources.flatMap(({ resource }) => writesTaken(resource));

  return [
    ...mutation
      .filter((member) => !taken.some((one) => one.name === member.name))
      .map((member) => `Mutation.${member.name} is a field no handler answers`),
    ...resources.flatMap(({ resource, type }) => {
      const { name } = resource;
      const said = schema.omissions.flatMap((one) =>
        one.kind === "mutation" && one.resource === name ? [one.operation as string] : [],
      );
      // What is in no input and why, whether it is in the type that is read or not.
      const reported = schema.omissions.flatMap((one) =>
        (one.kind === "field" || one.kind === "input") && one.resource === name ? [one.path] : [],
      );
      const writes = writesTaken(resource);
      const there = (operation: string): boolean =>
        writes.some(
          (one) =>
            one.operation === operation && mutation.some((member) => member.name === one.name),
        );
      const accepted = placed(inputFields(resource));
      const inputs = [
        { name: `${name}Input`, whole: true, wanted: there("create") || there("update") },
        { name: `${name}Changes`, whole: false, wanted: there("revise") },
      ];
      const versioned = type.members.some(
        (member) => member.name === "etag" && member.type === "String!",
      );
      const conditional = ["update", "revise", "remove"].some(there);
      const unnamed = schema.omissions.some(
        (one) => one.kind === "version" && one.resource === name,
      );
      const ownEtag = resource.fields.some((field) => fieldName(field) === "etag");

      return [
        ...writes.flatMap((one) => {
          const fields = mutation.filter((member) => member.name === one.name);
          const [field] = fields;
          const left = said.includes(one.operation);

          return field === undefined
            ? left
              ? []
              : [`Mutation has no field "${one.name}", and nothing says so`]
            : [
                ...(left ? [`Mutation.${one.name} is there, and is said to be left out`] : []),
                ...(fields.length === 1
                  ? []
                  : [`Mutation has ${fields.length} fields called "${one.name}"`]),
                ...(field.type === one.type
                  ? []
                  : [`Mutation.${one.name} is ${field.type}, not ${one.type}`]),
                ...(field.arguments.map((arg) => `${arg.name}: ${arg.type}`).join(", ") ===
                one.asked
                  ? []
                  : [`Mutation.${one.name} is not asked by (${one.asked})`]),
              ];
        }),
        ...inputs.flatMap(({ name: called, whole, wanted }) => {
          const input = definitions.find((one) => one.name === called && one.kind === INPUT);

          if (input === undefined) return wanted ? [`${called} is asked for, and is no input`] : [];
          if (!wanted) return [`${called} is an input no write takes`];

          return [
            ...accepted.flatMap(({ field, names }) => {
              const member = memberAt(definitions, input, names);
              const left = reported.some((path) => under(path, field.path));
              const at = `"${field.path.join(".")}" of ${called}`;
              // A field of the record's own is asked for only in a whole one.
              // One inside a nested value is wherever the value is sent.
              const has = !field.optional && (whole || names.length > 1);
              const inIt = names.length === 1 || memberAt(definitions, input, names.slice(0, -1));

              return member === undefined
                ? [
                    ...(left ? [] : [`${at} is not in the input, and nothing says so`]),
                    ...(has && inIt ? [`${at} has to be sent, and cannot be`] : []),
                  ]
                : [
                    ...(left ? [`${at} is in the input, and is said to be left out`] : []),
                    ...(member.type.endsWith("!") === (has && !holdsNull(field))
                      ? []
                      : [`${at} is ${member.type}, which is not as a write is held to it`]),
                  ];
            }),
            ...input.members
              .filter((member) => !accepted.some(({ names }) => names.join("\n") === member.name))
              .map((member) => `"${member.name}" of ${called} is nothing a write accepts`),
          ];
        }),
        ...(versioned === (conditional && !unnamed) || ownEtag
          ? []
          : [`${name} ${versioned ? "has" : "has no"} version, and is not said to`]),
      ];
    }),
  ];
};

const same = (left: readonly string[], right: readonly string[]): boolean =>
  left.join("\n") === right.join("\n");

// The words a list's descriptions use of the list itself, in the marks a
// field is named in. A field called one of them cannot be told from the word,
// so it is not asked after.
const LIST_WORDS = ["after", "next", "sort", "total", "offset"];

/** The fields of a resource a description names, in the marks a description names a field in. */
const namedIn = (resource: Resource, description: string | undefined): readonly string[] =>
  [...new Set([resource.key.name, ...resource.fields.map(fieldName)])].filter(
    (name) => !LIST_WORDS.includes(name) && (description ?? "").includes(`\`${name}\``),
  );

/**
 * A list is narrowed and ordered by what the routes narrow and order it by:
 * the fields `filterFields`, `rangeFields`, `containsFields` and
 * `sortFields` give, each in the ways they give it, less what is reported.
 * And it reads on by a cursor exactly where the routes have one: where they
 * have one under some sorts and none under others, `next`, `after` and `sort`
 * each name the fields it has none under, those and no other. A schema that
 * promised `next` in every order would have a client stop after one page of
 * such a list and take it for all of it.
 */
const argumentFaults = (made: Written, text: string): readonly string[] =>
  against(text, (definitions) => argumentsAgainst(made, definitions));

const argumentsAgainst = (made: Written, definitions: readonly Definition[]): readonly string[] => {
  const query = definitions.find((one) => one.name === "Query")?.members ?? [];
  const named = (name: string): Definition | undefined =>
    definitions.find((one) => one.name === name);

  return typed(made, definitions)
    .filter(({ resource }) => supports(resource, "list"))
    .flatMap(({ resource, type }) => {
      const { name } = resource;
      const list = query.find((member) => member.name === camelCase(resource.plural));
      const inType = (field: string): boolean => type.members.some((one) => one.name === field);
      const unoffered = (argument: "filter" | "sort"): readonly string[] =>
        made.schema.omissions.flatMap((one) =>
          one.kind === "argument" && one.resource === name && one.argument === argument
            ? [one.field]
            : [],
        );
      const [exact, ranges, containing] = [
        filterFields(resource).map((field) => field.name),
        rangeFields(resource).map((field) => field.name),
        containsFields(resource).map((field) => field.name),
      ];
      const narrowable = resource.fields
        .map(fieldName)
        .filter(
          (field) =>
            inType(field) &&
            (exact.includes(field) || ranges.includes(field) || containing.includes(field)),
        );
      const narrowed = narrowable.filter((field) => !unoffered("filter").includes(field));
      const filter = named(`${name}Filter`);
      const sorts = sortFields(resource)
        .map((field) => field.name)
        .filter(inType);
      const kept = ["true", "false", "null"];
      const sorted = sorts.filter((field) => !kept.includes(field));
      const orders = cursorOrders(resource);
      const cursor = orders.kind !== "none";
      const page = named(`${name}Page`);
      const asked = (list?.arguments ?? []).map((one) => `${one.name}: ${one.type}`);
      // The sorts the routes give no cursor under, of those a client of the
      // schema can ask for: one the enum leaves out cannot be sorted by here.
      const unpaged = (orders.kind === "some" ? orders.byOffset.map((field) => field.name) : [])
        .filter((field) => sorted.includes(field) && !LIST_WORDS.includes(field))
        .toSorted();
      const said: readonly (readonly [string, string | undefined])[] = [
        ["next", page?.members.find((one) => one.name === "next")?.description],
        ["after", list?.arguments.find((one) => one.name === "after")?.description],
        ["sort", list?.arguments.find((one) => one.name === "sort")?.description],
      ];

      return [
        ...(same(asked, [
          ...(narrowed.length === 0 ? [] : [`filter: ${name}Filter`]),
          ...(sorted.length === 0 ? [] : [`sort: ${name}Sort`]),
          "limit: Int",
          "offset: Int",
          ...(cursor ? ["after: String"] : []),
        ])
          ? []
          : [`the list of ${name} is asked by (${asked.join(", ")})`]),
        ...(same(
          (page?.members ?? []).map((one) => `${one.name}: ${one.type}`),
          [`items: [${name}!]!`, "total: Int!", ...(cursor ? ["next: String"] : [])],
        )
          ? []
          : [`a page of ${name} is not the routes' page`]),
        ...(same(
          unoffered("filter"),
          narrowable.filter((field) => unoffered("filter").includes(field)),
        )
          ? []
          : [`${name} reports a filter left out that the routes do not have`]),
        ...(same(
          (filter?.members ?? []).map((one) => one.name),
          narrowed,
        )
          ? []
          : [
              `${name}Filter narrows by (${(filter?.members ?? []).map((one) => one.name).join(", ")}), and the routes by (${narrowed.join(", ")})`,
            ]),
        ...narrowed.flatMap((field) => {
          const value = type.members.find((one) => one.name === field)?.of ?? "";
          const input = named(filter?.members.find((one) => one.name === field)?.of ?? "");
          const ways = (input?.members ?? []).map((one) => `${one.name}: ${one.type}`);

          return same(ways, [
            ...(exact.includes(field) ? [`is: ${value}`] : []),
            ...(ranges.includes(field) ? [`from: ${value}`, `to: ${value}`] : []),
            ...(containing.includes(field) ? ["contains: String"] : []),
          ])
            ? []
            : [
                `"${field}" of ${name} is narrowed by (${ways.join(", ")}), which is not the routes' ways`,
              ];
        }),
        ...(same(named(`${name}SortField`)?.values ?? [], sorted)
          ? []
          : [
              `${name}SortField is (${(named(`${name}SortField`)?.values ?? []).join(", ")}), and the routes sort by (${sorted.join(", ")})`,
            ]),
        ...(same(
          unoffered("sort"),
          sorts.filter((field) => kept.includes(field)),
        )
          ? []
          : [`${name} does not report each field it cannot sort by`]),
        ...(sorted.length === 0 ||
        same(
          (named(`${name}Sort`)?.members ?? []).map(
            (one) =>
              `${one.name}: ${one.type}${one.fallback === undefined ? "" : ` = ${one.fallback}`}`,
          ),
          [`by: ${name}SortField!`, "descending: Boolean = false"],
        )
          ? []
          : [`${name}Sort is not a field and a direction`]),
        ...said.flatMap(([member, description]) => {
          const names = namedIn(resource, description).toSorted();

          return same(names, unpaged)
            ? []
            : [
                `"${member}" of the list of ${name} says there is no cursor under a sort by (${names.join(", ")}), and the routes have none under (${unpaged.join(", ")})`,
              ];
        }),
      ];
    });
};

/** Everything the claims have against a schema and its text. */
const faults = (made: Written, text: string = made.text): readonly string[] => [
  ...documentFaults(text),
  ...fieldFaults(made, text),
  ...rootFaults(made, text),
  ...writeFaults(made, text),
  ...argumentFaults(made, text),
];

// ---- The law ------------------------------------------------------------------

describe("a project's resources as a GraphQL schema", () => {
  it("is GraphQL: its grammar, each name once, each type named one there is", async () => {
    await holds(anyProject, (project) => {
      const made = written(resourcesOf(project));

      expect(made === undefined ? [] : documentFaults(made.text)).toEqual([]);
    });
  });

  it("has every field of every resource in it, or reports it, and never both", async () => {
    await holds(anyProject, (project) => {
      const made = written(resourcesOf(project));

      expect(made === undefined ? [] : fieldFaults(made, made.text)).toEqual([]);
    });
  });

  it("has one field to ask by for each handler that reads, and none for an operation left out", async () => {
    await holds(anyProject, (project) => {
      const made = written(resourcesOf(project));

      expect(made === undefined ? [] : rootFaults(made, made.text)).toEqual([]);
    });
  });

  it("has one field to write by for each handler that writes, over an input that takes what the write does, or reports it", async () => {
    await holds(anyProject, (project) => {
      const made = written(resourcesOf(project));

      expect(made === undefined ? [] : writeFaults(made, made.text)).toEqual([]);
    });
  });

  it("narrows and orders a list by what the routes do, and by nothing else", async () => {
    await holds(anyProject, (project) => {
      const made = written(resourcesOf(project));

      expect(made === undefined ? [] : argumentFaults(made, made.text)).toEqual([]);
    });
  });

  it("says the same as a subgraph, with the key of each type that is read by one and nothing else", async () => {
    const joined = (project: Parameters<typeof resourcesOf>[0]) => {
      const resources = resourcesOf(project);
      const outcome = graphSchemaOf(resources, { subgraph: true });

      return { resources, outcome };
    };
    /** A type that says it is an entity, and by which field. */
    const KEYED = /^type (\w+) @key\(fields: "(\w+)"\) \{$/;

    await holds(anyProject, async (project) => {
      const { resources, outcome } = joined(project);
      const alone = written(resources);

      expect(outcome.kind === "ok").toBe(alone !== undefined);
      if (outcome.kind === "failed" || alone === undefined) return;

      const schema = outcome.value;
      const [link, blank, ...rest] = graphSchemaText(schema).split("\n");
      const keyed = rest.flatMap((line) => {
        const [, type, key] = KEYED.exec(line) ?? [];

        return type === undefined || key === undefined ? [] : [{ resource: type, key }];
      });

      // Take out what is added and it is the document of a service on its own.
      expect(link).toContain("extend schema @link(");
      expect(blank).toBe("");
      expect(rest.map((line) => line.replace(KEYED, "type $1 {")).join("\n")).toBe(alone.text);
      // An entity is a type a field of `Query` answers by its key, or is told of.
      expect(keyed).toEqual(schema.subgraph?.entities);
      expect(
        [
          ...keyed.map(({ resource }) => resource),
          ...schema.omissions.flatMap((one) => (one.kind === "entity" ? [one.resource] : [])),
        ].sort(),
      ).toEqual(
        resources
          .filter(
            (one) =>
              supports(one, "read") &&
              !schema.omissions.some(
                (left) => left.kind === "resource" && left.resource === one.name,
              ),
          )
          .map((one) => one.name)
          .sort(),
      );
      keyed.forEach(({ resource, key }) => {
        expect(resources.find((one) => one.name === resource)?.key.name).toBe(key);
      });
      // And it is GraphQL, with what the specification adds after it.
      expect((await read(`${graphSchemaText(schema)}${graphFederationText(schema)}`)).kind).toBe(
        "read",
      );
    });

    // Held against something: projects with an entity, and some with none.
    const entities = casesOf(anyProject).flatMap(({ value }) => {
      const { outcome } = joined(value);

      return outcome.kind === "ok" ? [outcome.value.subgraph?.entities.length ?? 0] : [];
    });

    expect(entities.filter((many) => many > 0).length).toBeGreaterThan(entities.length / 3);
    expect(entities.filter((many) => many === 0).length).toBeGreaterThan(0);
  });

  it("says each thing it leaves out once, to the run, as a warning under its own code", async () => {
    // Exhaustive on purpose: a new kind of omission has to say here what it is said as.
    const codes: Readonly<Record<GraphSchema["omissions"][number]["kind"], string>> = {
      field: "graphql/field-left-out",
      "enum-as-text": "graphql/enum-as-text",
      argument: "graphql/argument-left-out",
      reference: "graphql/reference-unnamed",
      resource: "graphql/resource-left-out",
      input: "graphql/input-left-out",
      mutation: "graphql/mutation-left-out",
      version: "graphql/version-unnamed",
      entity: "graphql/entity-unkeyed",
    };

    await holds(anyProject, (project) => {
      const outcome = graphSchemaOf(resourcesOf(project));

      if (outcome.kind === "failed") return;

      const { omissions } = outcome.value;

      // What the claims above read as "reported" is what a person is told.
      expect(outcome.diagnostics.map((one) => [one.severity, one.code])).toEqual(
        omissions.map((one) => ["warning", codes[one.kind]]),
      );
      expect(repeated(omissions.map((one) => JSON.stringify(one)))).toEqual([]);
    });
  });

  it("is refused only for a name two things would have, or for nothing to ask", async () => {
    await holds(anyProject, (project) => {
      const resources = resourcesOf(project);
      const outcome = graphSchemaOf(resources);
      // Worked out here a second time, from the rule as it is written down:
      // the five names a resource takes, the name it is asked by for each
      // handler that reads, and the names the language keeps. A name to ask
      // by is held only for a handler there is: a resource that is listed
      // and never read has no field for one record, so its name as one is
      // nothing a list of another's can meet.
      const named = resources.filter((resource) => sayable(resource.name));
      const types = [
        ...GRAPH_NAMES,
        ...named.flatMap(({ name }) =>
          ["", "Page", "Filter", "Sort", "SortField"].map((ending) => `${name}${ending}`),
        ),
      ];
      const asked = named.flatMap((resource) => [
        ...(supports(resource, "read") ? [camelCase(resource.name)] : []),
        ...(supports(resource, "list") ? [camelCase(resource.plural)] : []),
      ]);
      const meet = repeated(types).length > 0 || repeated(asked).length > 0;
      const errors = outcome.diagnostics.filter((one) => one.severity === "error");

      expect(outcome.kind).toBe(
        meet || !resources.some((one) => supports(one, "read") || supports(one, "list"))
          ? "failed"
          : outcome.kind,
      );
      expect(errors.map((one) => one.code).filter((code) => code !== "graphql/name-taken")).toEqual(
        outcome.kind === "failed" && !meet ? ["graphql/nothing-to-ask"] : [],
      );
      expect(outcome.kind === "failed").toBe(errors.length > 0);
      expect(meet).toBe(errors.some((one) => one.code === "graphql/name-taken"));
    });
  });

  it("is held against projects that have a schema, with what the claims are about in them", () => {
    const cases = casesOf(anyProject).map(({ value }) => {
      const resources = resourcesOf(value);

      return { resources, made: written(resources) };
    });
    const schemas = cases.flatMap(({ made }) => (made === undefined ? [] : [made]));
    const omitted = (kind: GraphSchema["omissions"][number]["kind"]): number =>
      schemas.filter((made) => made.schema.omissions.some((one) => one.kind === kind)).length;

    // Most projects are a schema, and most of those of both resources.
    expect(schemas.length).toBeGreaterThan(cases.length / 2);
    expect(schemas.filter((made) => made.resources.length === 2).length).toBeGreaterThan(
      cases.length / 3,
    );
    // Some are refused, or the claim about refusal is held against nothing.
    expect(
      cases.filter(({ made, resources }) => made === undefined && resources.length > 0).length,
    ).toBeGreaterThan(0);
    // And each thing a schema may leave out is left out of some.
    expect(
      (
        ["field", "enum-as-text", "argument", "reference", "input", "mutation", "version"] as const
      ).filter((kind) => omitted(kind) === 0),
    ).toEqual([]);
    // Every write is offered somewhere, and a version beside a record.
    expect(
      (["create", "update", "revise", "remove"] as const).filter(
        (operation) =>
          !schemas.some((made) => made.schema.mutation.some((one) => one.operation === operation)),
      ),
    ).toEqual([]);
    expect(schemas.filter((made) => made.schema.versions.length > 0).length).toBeGreaterThan(0);
    // A list with a cursor in some orders and none in others: one that
    // names such a sort, and one with such a sort that the schema does not
    // offer and so must not name.
    const offsetOnly = (resource: Resource): readonly string[] => {
      const orders = cursorOrders(resource);

      return supports(resource, "list") && orders.kind === "some"
        ? orders.byOffset.map((field) => field.name)
        : [];
    };

    expect(
      schemas.filter((made) => made.text.includes(", which has no cursor: there a page")).length,
    ).toBeGreaterThan(0);
    expect(
      schemas.filter((made) =>
        typed(made, definitionsOf(made.text)).some(({ resource }) =>
          offsetOnly(resource).some(
            (field) =>
              !(
                definitionsOf(made.text).find((one) => one.name === `${resource.name}SortField`)
                  ?.values ?? []
              ).includes(field),
          ),
        ),
      ).length,
    ).toBeGreaterThan(0);
    // A resource asked for by a name another holds only when it is read: a
    // list called what one record of the other would be, in a schema.
    expect(
      schemas.filter(({ resources }) =>
        resources.some((one) =>
          resources.some(
            (other) =>
              other !== one &&
              supports(one, "list") &&
              !supports(other, "read") &&
              camelCase(one.plural) === camelCase(other.name),
          ),
        ),
      ).length,
    ).toBeGreaterThan(0);
    // A record that follows a reference.
    expect(schemas.filter((made) => / {2}thread: Thread\n/.test(made.text)).length).toBeGreaterThan(
      0,
    );
    expect(
      schemas.filter((made) => /Record: (Thread|Message)\n/.test(made.text)).length,
    ).toBeGreaterThan(0);
  });
});

// ---- What a schema says of itself ---------------------------------------------

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH = "\\";
const unit = (code: number): string => String.fromCharCode(code);

/** What would end a string of a schema document, or be read as more of the document, were it written as it is. */
const TEXTS: readonly [string, ...string[]] = [
  '" } type Injected { a: Int } "',
  '"""',
  '""" } type Injected { a: Int } """',
  `ends in one ${BACKSLASH}`,
  `${BACKSLASH}"`,
  `${BACKSLASH}u0041 and ${BACKSLASH}n`,
  "two\nlines\r\nand a\ttab",
  "# a comment, were it outside",
  `nobody sees${unit(0x200b)} this${unit(0x2028)} or${unit(0)} that${unit(0x202e)}`,
  // Half of a pair, which is no character: GraphQL refuses it even escaped.
  `half${unit(0xd83d)} of a pair`,
  `the other${unit(0xdca9)} half`,
  `a whole ${unit(0xd83d)}${unit(0xdca9)} pair`,
  '@deprecated(reason: "x")',
  "} extend type Query { hacked: String }",
];

/**
 * A field with a text said of it, and of every field inside it. Said of the
 * resource and not of the schema it was read from: a reader of schemas
 * refuses some of these texts (half of a pair, as a character nobody can
 * see), and the schema is written from resources whoever made them.
 */
const toldField = (field: FieldNode, text: Gen<string>, seed: number): FieldNode => ({
  ...field,
  description: text(derive(seed, 0), 1),
  shape: toldShape(field.shape, text, derive(seed, 1)),
});

const toldShape = (shape: FieldShape, text: Gen<string>, seed: number): FieldShape => {
  // A subset on purpose: the three shapes that hold fields.
  switch (shape.kind) {
    case "object":
      return {
        ...shape,
        fields: shape.fields.map((field, at) => toldField(field, text, derive(seed, 10 + at))),
      };
    case "array":
      return { ...shape, of: toldShape(shape.of, text, derive(seed, 2)) };
    case "union":
      return {
        ...shape,
        variants: shape.variants.map((variant, at) =>
          toldShape(variant, text, derive(seed, 10 + at)),
        ),
      };
    default:
      return shape;
  }
};

/** The same resources with hostile text everywhere one has a place for a description. */
const told = (resources: readonly Resource[], seed: number): readonly Resource[] =>
  resources.map((resource, at) => ({
    ...resource,
    description: oneOf(TEXTS)(derive(seed, at), 1),
    fields: resource.fields.map((field, within) =>
      toldField(field, oneOf(TEXTS), derive(seed, 100 * (at + 1) + within)),
    ),
  }));

type Told = Readonly<{ project: Project; seed: number }>;

const anyTold: Gen<Told> = (seed, size) => ({ project: anyProject(seed, size), seed });

/** A text as a document can hold it: without what is half of a pair. */
const sound = (text: string): string => text.replace(/\p{Cs}/gu, "");

describe("what a schema says of itself", () => {
  it("is a string of the document, the same string, and changes nothing else in it", async () => {
    await holds(anyTold, ({ project, seed }) => {
      const resources = resourcesOf(project);
      const before = written(resources);
      const after = written(told(resources, seed));

      expect(after === undefined).toBe(before === undefined);
      if (before === undefined || after === undefined) return;

      expect(faults(after)).toEqual([]);

      const [was, is] = [definitionsOf(before.text), definitionsOf(after.text)];
      // The same definitions with the same fields of the same types: a
      // description that got out of its string would be one more, or one less.
      const shape = (definitions: readonly Definition[]): unknown =>
        definitions.map((one) => [
          one.kind,
          one.name,
          one.values,
          one.members.map((member) => [
            member.name,
            member.type,
            member.arguments.map((argument) => [argument.name, argument.type]),
          ]),
        ]);

      expect(shape(is)).toEqual(shape(was));

      // And each text is read back as it was said, with what the schema
      // adds to it after it as a paragraph of its own.
      const heard = (said: string | undefined, description: string | undefined): boolean =>
        said === undefined ||
        description === sound(said) ||
        (description ?? "").startsWith(`${sound(said)}\n\n`);

      expect(
        typed(after, is).flatMap(({ resource, type }) => [
          ...(heard(resource.description, type.description) ? [] : [resource.name]),
          ...placed(resource.fields).flatMap(({ field, names }) => {
            const member = memberAt(is, type, names);

            return member === undefined || heard(field.description, member.description)
              ? []
              : [`${resource.name}.${names.join(".")}`];
          }),
        ]),
      ).toEqual([]);
    });
  });

  it("is held against text that is in the schema: every text is read back out of one", () => {
    const read = casesOf(anyTold).flatMap(({ value }) => {
      const made = written(told(resourcesOf(value.project), value.seed));

      return made === undefined
        ? []
        : definitionsOf(made.text).flatMap((one) => [
            ...(one.description === undefined ? [] : [one.description]),
            ...one.members.flatMap((member) =>
              member.description === undefined ? [] : [member.description],
            ),
          ]);
    });

    expect(TEXTS.filter((text) => !read.some((one) => one.startsWith(sound(text))))).toEqual([]);
  });
});

// ---- That it can fail -----------------------------------------------------------

describe("it is a law that can fail", () => {
  const thread: JsonSchema = {
    title: "Thread",
    type: "object",
    properties: {
      subject: { type: "string", maxLength: 80 },
      state: { type: "string", enum: ["open", "closed"] },
      shipTo: { type: "object", properties: { street: { type: "string" } } },
      "bed-number": { type: "integer" },
    },
    required: ["subject"],
  };
  const message: JsonSchema = {
    title: "Message",
    type: "object",
    properties: {
      threadId: { type: "string", format: "uuid", "x-formation-references": "Thread" },
      body: { type: "string" },
    },
    required: ["threadId", "body"],
  };
  const resources = resourcesOf({ thread: { schema: thread }, message: { schema: message } });
  const made = written(resources);

  if (made === undefined) throw new Error("the schema the faults are planted in was not written");

  /**
   * The text with one piece of it changed. The piece has to be there to
   * change, and what is left has to be GraphQL still: a claim that found
   * fault with text nothing could read would have shown nothing about itself.
   */
  const changed = (from: RegExp | string, to: string): string => {
    const pieces = made.text.split(from);
    const text = pieces.join(to);

    expect(pieces.length).toBe(2);
    expect(read(text).kind).toBe("read");

    return text;
  };
  /** A field or an argument with the description over it, at this depth. */
  const described = (indent: string, line: string): RegExp =>
    new RegExp(`${indent}"[^\\n]*"\\n${indent}${line.replace(/[()[\]!]/g, "\\$&")}\\n`);
  const about = (found: readonly string[], words: string): readonly string[] =>
    found.filter((fault) => fault.includes(words));

  it("finds nothing in the schema as it is written", () => {
    expect(faults(made)).toEqual([]);
    expect(made.schema.omissions.map((one) => one.kind)).toEqual(["field"]);
  });

  it("finds text that is not GraphQL, under every claim", () => {
    const broken = made.text.replace("type Thread {", "type Thread (");

    expect(broken).not.toBe(made.text);
    expect(about(documentFaults(broken), "not GraphQL")).toHaveLength(1);
    expect(about(fieldFaults(made, broken), "not GraphQL")).toHaveLength(1);
    expect(about(rootFaults(made, broken), "not GraphQL")).toHaveLength(1);
    expect(about(argumentFaults(made, broken), "not GraphQL")).toHaveLength(1);
    expect(about(documentFaults(`${made.text}"unended\n`), "not GraphQL")).toHaveLength(1);
    // A value of an enum called as a value already is: the parser's to refuse.
    expect(
      about(
        documentFaults(
          made.text.replace("enum ThreadState {\n  open\n", "enum ThreadState {\n  null\n"),
        ),
        "not GraphQL",
      ),
    ).toHaveLength(1);
  });

  it("finds a name defined twice, and a type named that is not defined", () => {
    expect(
      about(
        documentFaults(`${made.text}\ntype Thread {\n  id: ID!\n}\n`),
        'defines "Thread" twice',
      ),
    ).toHaveLength(1);
    expect(
      about(documentFaults(changed("enum ThreadState {", "enum ThreadCondition {")), "not defined"),
    ).not.toEqual([]);
    expect(
      about(
        documentFaults(
          changed(
            "  id: ID!\n  subject: String!\n",
            "  id: ID!\n  subject: String!\n  subject: Int\n",
          ),
        ),
        "two fields",
      ),
    ).toHaveLength(1);
  });

  it("finds what a parser of grammar does not: an input in an answer, a subscription, a kept name", () => {
    expect(
      about(
        documentFaults(
          changed("  id: ID!\n  subject: String!\n", "  id: ID!\n  subject: ThreadFilter\n"),
        ),
        "cannot stand in an answer",
      ),
    ).toHaveLength(1);
    expect(
      about(
        documentFaults(changed("    filter: ThreadFilter\n", "    filter: Thread\n")),
        "cannot stand in what is sent",
      ),
    ).toHaveLength(1);
    expect(
      about(
        documentFaults(`${made.text}\ntype Subscription {\n  a: Int\n}\n`),
        "nothing is followed",
      ),
    ).toHaveLength(1);
    expect(
      about(
        documentFaults(
          changed("  id: ID!\n  subject: String!\n", "  id: ID!\n  __subject: String!\n"),
        ),
        "no GraphQL name",
      ),
    ).toHaveLength(1);
    expect(
      about(documentFaults(`${made.text}\nscalar String\n`), "which every schema has already"),
    ).toHaveLength(1);
    expect(
      about(documentFaults(`${made.text}\nextend type Query {\n  more: Int\n}\n`), "no use for"),
    ).toHaveLength(1);
    expect(about(documentFaults(`${made.text}\n`), "one line's end")).toHaveLength(1);
    expect(
      about(
        documentFaults(changed("A page of threads.", `A page${unit(0x200b)} of threads.`)),
        "nobody can see",
      ),
    ).toHaveLength(1);
  });

  it("finds a field that is neither in the schema nor reported, at any depth", () => {
    expect(fieldFaults(made, changed("  id: ID!\n  subject: String!\n", "  id: ID!\n"))).toEqual([
      '"subject" of Thread is not in the schema, and nothing says so',
    ]);
    expect(
      fieldFaults(
        made,
        changed("type ThreadShipTo {\n  street: String\n", "type ThreadShipTo {\n  road: String\n"),
      ),
    ).toEqual(['"shipTo.street" of Thread is not in the schema, and nothing says so']);
    // A field the record does not have, under a name made to fit.
    expect(
      about(
        fieldFaults(
          made,
          changed(
            "  id: ID!\n  subject: String!\n",
            "  id: ID!\n  subject: String!\n  bed_number: Int\n",
          ),
        ),
        "no field of the record's",
      ),
    ).toEqual(['"bed_number" of Thread is no field of the record\'s']);
    // Left out and not said, and said and not left out.
    expect(fieldFaults({ ...made, schema: { ...made.schema, omissions: [] } }, made.text)).toEqual([
      '"bed-number" of Thread is not in the schema, and nothing says so',
    ]);
    expect(
      fieldFaults(
        {
          ...made,
          schema: {
            ...made.schema,
            omissions: [
              ...made.schema.omissions,
              { kind: "field", resource: "Thread", path: ["subject"], why: "union" },
            ],
          },
        },
        made.text,
      ),
    ).toEqual(['"subject" of Thread is in the schema, and is said to be left out']);
    expect(
      about(
        fieldFaults(
          {
            ...made,
            schema: {
              ...made.schema,
              omissions: [
                ...made.schema.omissions,
                { kind: "field", resource: "Thread", path: ["nowhere"], why: "union" },
              ],
            },
          },
          made.text,
        ),
        "is no field",
      ),
    ).toHaveLength(1);
  });

  it("finds a record a reference could give that is neither given nor reported", () => {
    expect(fieldFaults(made, changed(described("  ", "thread: Thread"), ""))).toEqual([
      "Message points at 1 records it could give, and gives 0 and reports 0",
    ]);
    expect(fieldFaults(made, changed("  thread: Thread\n", "  thread: [Thread]\n"))).toEqual([
      '"thread" of Message is no field of the record\'s',
    ]);
  });

  it("finds a handler with no field, with two, and a field no handler answers", () => {
    expect(rootFaults(made, changed(described("  ", "thread(id: ID!): Thread"), ""))).toEqual([
      'Query has 0 fields called "thread", and one handler',
    ]);
    expect(
      rootFaults(
        made,
        changed("  thread(id: ID!): Thread\n", "  thread(id: ID!): Thread\n  thread: Thread\n"),
      ),
    ).toEqual(['Query has 2 fields called "thread", and one handler']);
    expect(
      rootFaults(made, changed("  thread(id: ID!): Thread\n", "  thread(key: ID!): Thread\n")),
    ).toEqual(["Query.thread is not asked by (id: ID!)"]);
    expect(
      rootFaults(made, changed("  thread(id: ID!): Thread\n", "  thread(id: ID!): Thread!\n")),
    ).toEqual(["Query.thread is Thread!, not Thread"]);
    expect(
      rootFaults(
        made,
        changed("  thread(id: ID!): Thread\n", "  thread(id: ID!): Thread\n  inbox: MessagePage\n"),
      ),
    ).toEqual(["Query.inbox is a field no handler answers"]);
    // An operation left out: the same document, for a project whose
    // messages have no list.
    const unlisted = resourcesOf({
      thread: { schema: thread },
      message: { schema: message, operations: ["read", "create"] },
    });

    expect(rootFaults({ ...made, resources: unlisted }, made.text)).toEqual([
      "Query.messages is a field no handler answers",
    ]);
  });

  it("finds a write with no field, with one no handler answers, and an input that is not what a write takes", () => {
    const found = (from: RegExp | string, to: string): readonly string[] =>
      writeFaults(made, changed(from, to));

    expect(found(described("  ", "createThread(input: ThreadInput!): Thread"), "")).toEqual([
      'Mutation has no field "createThread", and nothing says so',
    ]);
    expect(
      about(
        found(
          "  createThread(input: ThreadInput!): Thread\n",
          "  createThread(input: ThreadInput!): Thread\n  importThreads(file: String): Int\n",
        ),
        "no handler answers",
      ),
    ).toHaveLength(1);
    expect(
      about(
        found(
          "  createThread(input: ThreadInput!): Thread\n",
          "  createThread(input: ThreadInput!): Thread!\n",
        ),
        "is Thread!, not Thread",
      ),
    ).toHaveLength(1);
    // A field fewer in an input, one that is not asked for as it has to be,
    // and one a write has nothing to do with.
    expect(found("input ThreadInput {\n  subject: String!\n", "input ThreadInput {\n")).toEqual([
      '"subject" of ThreadInput is not in the input, and nothing says so',
      '"subject" of ThreadInput has to be sent, and cannot be',
    ]);
    expect(
      found(
        "input ThreadInput {\n  subject: String!\n",
        "input ThreadInput {\n  id: ID\n  subject: String\n",
      ),
    ).toEqual([
      '"subject" of ThreadInput is String, which is not as a write is held to it',
      '"id" of ThreadInput is nothing a write accepts',
    ]);
    // The same operation said to be left out, and an operation there is no more.
    expect(
      about(
        writeFaults(
          {
            ...made,
            schema: {
              ...made.schema,
              omissions: [
                ...made.schema.omissions,
                {
                  kind: "mutation",
                  resource: "Thread",
                  operation: "create",
                  why: "nothing-to-send",
                },
              ],
            },
          },
          made.text,
        ),
        "is said to be left out",
      ),
    ).toHaveLength(1);
    const kept = resourcesOf({
      thread: { schema: thread, operations: ["list", "read"] },
      message: { schema: message },
    });

    expect(about(writeFaults({ ...made, resources: kept }, made.text), "no handler")).toHaveLength(
      4,
    );
  });

  it("finds a list narrowed or ordered by more than the routes, or by less", () => {
    const found = (from: RegExp | string, to: string): readonly string[] =>
      argumentFaults(made, changed(from, to));

    // One way fewer, one way more, and a field fewer.
    expect(
      found(
        'input ThreadSubjectFilter {\n  "Exactly this value."\n  is: String\n',
        "input ThreadSubjectFilter {\n",
      ),
    ).toHaveLength(1);
    expect(
      about(
        found("  is: ThreadState\n", "  is: ThreadState\n  contains: String\n"),
        "not the routes' ways",
      ),
    ).toHaveLength(1);
    expect(
      about(found("  is: ThreadState\n", "  is: String\n"), "not the routes' ways"),
    ).toHaveLength(1);
    expect(
      about(found("  state: ThreadStateFilter\n", ""), "ThreadFilter narrows by"),
    ).toHaveLength(1);
    expect(
      about(
        found("enum ThreadSortField {\n  id\n", "enum ThreadSortField {\n"),
        "ThreadSortField is",
      ),
    ).toHaveLength(1);
    expect(
      about(found(described("    ", "filter: ThreadFilter"), ""), "the list of Thread is asked by"),
    ).toHaveLength(1);
    expect(
      about(
        found(
          '  descending: Boolean = false\n}\n\n"A whole thread',
          '  descending: Boolean = true\n}\n\n"A whole thread',
        ),
        "ThreadSort is not",
      ),
    ).toHaveLength(1);
    // A cursor the routes have and the schema does not, and the page with it.
    expect(
      about(
        found(/ {4}"[^\n]*"\n {4}after: String\n {2}\): ThreadPage/, "  ): ThreadPage"),
        "the list of Thread is asked by",
      ),
    ).toHaveLength(1);
    expect(
      about(
        found("type ThreadPage {\n  items: [Thread!]!", "type ThreadPage {\n  items: [Thread]!"),
        "not the routes' page",
      ),
    ).toHaveLength(1);
    // A list of messages has no cursor under a sort by `body`, which is
    // text of any length. A page that does not say so, one that says it of a
    // field that has a cursor, and one that says it of both.
    expect(
      found(
        " Never under a `sort` by `body`, which has no cursor: there a page says nothing of what follows it, and `total` says how far the list goes.",
        "",
      ),
    ).toEqual([
      '"next" of the list of Message says there is no cursor under a sort by (), and the routes have none under (body)',
    ]);
    expect(
      found("Refused under a `sort` by `body`:", "Refused under a `sort` by `threadId`:"),
    ).toEqual([
      '"after" of the list of Message says there is no cursor under a sort by (threadId), and the routes have none under (body)',
    ]);
    expect(
      found(" By `body` the list has no cursor", " By `body` or `id` the list has no cursor"),
    ).toEqual([
      '"sort" of the list of Message says there is no cursor under a sort by (body, id), and the routes have none under (body)',
    ]);
    // And one that says it where every order has a cursor.
    expect(
      about(
        found(
          'to be sent back as `after`. There exactly when at least one more follows this page in the order the list is in."\n  next: String\n}\n\ninput ThreadSubjectFilter',
          'to be sent back as `after`. Never under a `sort` by `subject`."\n  next: String\n}\n\ninput ThreadSubjectFilter',
        ),
        '"next" of the list of Thread',
      ),
    ).toHaveLength(1);
    // A filter said to be left out that is offered, and one the routes do not have.
    const unoffered = (field: string): Written => ({
      ...made,
      schema: {
        ...made.schema,
        omissions: [
          ...made.schema.omissions,
          {
            kind: "argument",
            resource: "Thread",
            field,
            argument: "filter",
            why: "type-name-taken",
          },
        ],
      },
    });

    expect(
      about(argumentFaults(unoffered("subject"), made.text), "ThreadFilter narrows by"),
    ).toHaveLength(1);
    expect(
      about(argumentFaults(unoffered("shipTo"), made.text), "that the routes do not have"),
    ).toHaveLength(1);
  });
});

// ---- The key in a project's config ------------------------------------------------

const directory = mkdtempSync(join(tmpdir(), "formation-laws-surfaces-"));

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const configOf = (project: Project, graphql: string | undefined): ProjectConfig => ({
  server: {
    api: project.api,
    db: "postgres",
    client: "fetch",
    out: "src/resources",
    app: "src/app.ts",
    openapi: "/openapi.json",
    ...(graphql === undefined ? {} : { graphql }),
  },
  resources: (["thread", "message"] as const).map((name) => {
    const { key, plural, operations } = project[name];

    return {
      schema: `schemas/${name}.json`,
      ...(key === undefined ? {} : { key }),
      ...(plural === undefined ? {} : { plural }),
      ...(operations === undefined ? {} : { operations }),
    };
  }),
});

/** Everything a run of a project comes to: its files, or what it said in refusing. */
const generated = async (project: Project, graphql: string | undefined): Promise<unknown> => {
  const root = mkdtempSync(join(directory, "project-"));

  mkdirSync(join(root, "schemas"));
  writeFileSync(join(root, "schemas/thread.json"), JSON.stringify(project.thread.schema));
  writeFileSync(join(root, "schemas/message.json"), JSON.stringify(project.message.schema));

  const outcome = await generateProject(configOf(project, graphql), root);

  rmSync(root, { recursive: true, force: true });

  // A path under the project's own folder is that folder's each time, in
  // what a run says and in where it says a schema was read from.
  const diagnostics = outcome.diagnostics.map((one) =>
    Object.fromEntries(
      Object.entries(one).map(([key, value]) => [
        key,
        typeof value === "string" ? value.split(root).join("<root>") : value,
      ]),
    ),
  );

  return outcome.kind === "ok"
    ? { kind: outcome.kind, files: outcome.value.files, diagnostics }
    : { kind: outcome.kind, diagnostics };
};

// Fewer cases than the claims above: each is a project generated twice.
const PROJECTS = 16;

describe('"graphql" in a project\'s config', () => {
  it('writes nothing while it is "none": every file is the file of a config that does not say it', async () => {
    await holds(
      anyProject,
      async (project) => {
        expect(await generated(project, "none")).toEqual(await generated(project, undefined));
      },
      PROJECTS,
    );
  }, 240_000);

  it("is held against projects that are generated", async () => {
    const kinds = await Promise.all(
      casesOf(anyProject, PROJECTS).map(
        async ({ value }) =>
          ((await generated(value, undefined)) as Readonly<{ kind: string }>).kind,
      ),
    );

    expect(kinds.filter((kind) => kind === "ok").length).toBeGreaterThan(PROJECTS / 3);
  }, 240_000);

  it("takes the word that serves a schema beside Hono, Express and Fastify, and writes the same module to answer beside each", async () => {
    await holds(
      anyProject,
      async (project) => {
        type Run = Readonly<{
          kind: string;
          files?: readonly Readonly<{ path: string; content: string }>[];
          diagnostics: readonly Readonly<{ code: string; severity: string }>[];
        }>;
        const served = (await generated(project, "graph")) as Run;
        const without = (await generated(project, undefined)) as Readonly<{ kind: string }>;
        /** What answers, and what it answers by: the two modules no framework is in. */
        const answering = (run: Run): readonly (string | undefined)[] =>
          ["src/graphql/graph.ts", "src/graphql/schema.ts"].map(
            (path) => run.files?.find((file) => file.path === path)?.content,
          );

        if (without.kind === "ok" && served.kind !== "ok") {
          // Beside any of the three, a project that is generated without the
          // key is refused with it only for what its schema is refused for.
          expect(
            served.diagnostics
              .filter((one) => one.severity === "error")
              .map((one) => one.code)
              .filter((code) => code !== "graphql/name-taken" && code !== "graphql/nothing-to-ask"),
          ).toEqual([]);
        } else {
          expect(served.kind).toBe(without.kind);
        }

        // The same project on each of the other two frameworks comes to the
        // same thing: refused for the same reasons, or the same two modules to
        // the letter, reached through a route of the framework's own.
        const others = await Promise.all(
          (["hono", "express", "fastify"] as const)
            .filter((api) => api !== project.api)
            .map(async (api) => (await generated({ ...project, api }, "graph")) as Run),
        );

        others.forEach((other) => {
          expect(other.kind).toBe(served.kind);
          expect(other.diagnostics.filter((one) => one.severity === "error")).toEqual(
            served.diagnostics.filter((one) => one.severity === "error"),
          );
          expect(answering(other)).toEqual(answering(served));
        });
        if (served.kind === "ok") {
          expect(answering(served)).not.toContain(undefined);
          expect(
            new Set(
              [served, ...others].map(
                (run) => run.files?.find((file) => file.path === "src/graphql/routes.ts")?.content,
              ),
            ).size,
          ).toBe(3);
        }
        // As a subgraph it is generated where the graph is, and where that is
        // refused for the same reasons: with the same route, and a schema and a
        // module that answers that say more.
        const joined = (await generated(project, "subgraph")) as Run;

        expect(joined.kind).toBe(served.kind);
        expect(joined.diagnostics.filter((one) => one.severity === "error")).toEqual(
          served.diagnostics.filter((one) => one.severity === "error"),
        );
        if (served.kind === "ok") {
          const differ = (joined.files ?? []).filter(
            (file) => served.files?.find((one) => one.path === file.path)?.content !== file.content,
          );

          expect(joined.files?.map((file) => file.path)).toEqual(
            served.files?.map((file) => file.path),
          );
          expect(differ.map((file) => file.path).sort()).toEqual([
            "src/graphql/graph.ts",
            "src/graphql/schema.ts",
          ]);
        }
        expect(await generated(project, "/graphql")).toMatchObject({
          kind: "failed",
          diagnostics: [{ message: 'Unknown graphql "/graphql". Known: none, graph, subgraph.' }],
        });
      },
      PROJECTS,
    );
  }, 240_000);
});

// ---- The schema, served -----------------------------------------------------------

/**
 * What follows runs what is generated. A project made at random is generated
 * whole with `"graphql": "graph"`, compiled as the project would compile it,
 * and loaded: its own `createApp` over its own `memoryRepositories`, asked
 * through Hono as a request would ask it.
 *
 * One claim is held, and the others follow from it: **what the graph answers
 * a caller is what the routes answer that caller.** The graph has no rules of
 * its own to get wrong. Who may list, which records are whose and what goes
 * on record are the handlers' to say, and the routes are the handlers asked
 * the plain way. So every field of every type is asked for as each of four
 * callers, and each answer is put beside the routes' answers to the same
 * caller: a page, a record by its key, and the record each field points at.
 * A record a rule keeps from a caller is then null by every way of reaching
 * it, since by every way the routes say there is none, and a caller who may
 * not list is told what the routes tell them, word for word.
 *
 * A write is held to the same claim, asked of two projects' worth of records
 * that are alike: one is written to through a route and the other through the
 * graph, by the same caller with the same values, and what each was answered,
 * what each stored and what went on record of each have to be the same.
 *
 * The limits are asked about apart: they are the one thing the graph decides
 * with nothing to compare it to.
 */

// A generated service imports three packages. They are installed where the
// example that is such a service is, and a folder outside the repository is
// given a link to each: see `zodScratch` in `./made`, which is the same thing
// for one package, and says why the folder is not in the repository's tree.
const INSTALLED = fileURLToPath(new URL("../examples/golden-api/node_modules/", import.meta.url));
const IMPORTED = ["graphql", "hono", "zod"] as const;

const runDirectory = mkdtempSync(join(tmpdir(), "formation-laws-served-"));

mkdirSync(join(runDirectory, "node_modules"));
// A junction on Windows, which needs no rights a test has not got.
IMPORTED.forEach((name) =>
  symlinkSync(join(INSTALLED, name), join(runDirectory, "node_modules", name), "junction"),
);
// The compiled modules are ES modules, and say so by where they are.
writeFileSync(join(runDirectory, "package.json"), JSON.stringify({ type: "module" }));

afterAll(() => {
  // Each link first and as a link, so nothing walks through one into the
  // package it points at.
  IMPORTED.forEach((name) => unlinkSync(join(runDirectory, "node_modules", name)));
  rmSync(runDirectory, { recursive: true, force: true });
});

/** Which of its records a resource gives a caller: those a list of its own names them in, those they made, those of a thread they are given, or all. */
type Rule = "list" | "stamp" | "pointer" | "all";

type Kept = Readonly<{
  /** Open to anyone, signed in or not, and so with no rule: every record is everyone's. */
  open: boolean;
  /** Reading asks a role, and not only a sign-in. */
  role: boolean;
  rule: Rule;
  operations: readonly string[] | undefined;
}>;

type Served = Readonly<{
  thread: JsonSchema;
  message: JsonSchema;
  kept: Readonly<{ thread: Kept; message: Kept }>;
  /** The message's field that holds a thread's key. */
  pointer: string;
  /** Whether a message may point at another message. */
  again: boolean;
  /** Whether a thread is known by a code its client chooses. */
  coded: boolean;
  /** Whether reads are put on record. */
  reads: boolean;
}>;

const MEMBERS = "members";
const OWNER = "owner";
const SHARED = "sharedWith";
const AUTHOR = "author";
const AGAIN = "replyTo";

const A_LIST: JsonSchema = { type: "array", items: { type: "string" } };
const A_STAMP: JsonSchema = { type: "string", readOnly: true, "x-formation-caller": "creator" };

// Every set has `create`: the records a case asks about are made through the
// routes, as a client would make them.
const SERVED_OPERATIONS: readonly [
  readonly string[] | undefined,
  ...(readonly string[] | undefined)[],
] = [
  undefined,
  undefined,
  undefined,
  ["list", "read", "create"],
  ["list", "create"],
  ["read", "create", "delete"],
];

/**
 * A schema with nothing in it that only the server writes. A field no client
 * sends and no rule fills is stored through a function the app hands its
 * repositories, and nothing here has one to hand over for a schema made at
 * random: such a project could be generated and not run.
 */
const sendable = (schema: JsonSchema): JsonSchema =>
  Object.fromEntries(
    Object.entries(schema)
      .filter(([name]) => name !== "readOnly")
      .map(([name, value]) => [
        name,
        Array.isArray(value)
          ? value.map((one: unknown) =>
              typeof one === "object" && one !== null ? sendable(one as JsonSchema) : one,
            )
          : typeof value === "object" && value !== null
            ? sendable(value as JsonSchema)
            : value,
      ]),
  );

type Schemas = Readonly<{ thread: JsonSchema; message: JsonSchema }>;

/**
 * Two schemas without the fields no example can be made with. The records a
 * case asks about are made from each resource's example, and a schema made
 * at random has fields no value can be chosen for (a type nothing reads, a
 * name no path can hold). The run says which, and each is taken out here,
 * one at a time, until an example can be made or nothing more is named.
 */
const exemplified = (schemas: Schemas, coded: boolean, tries = 12): Schemas => {
  const [thread, message] = resourcesOf({
    thread: { schema: schemas.thread, ...(coded ? { key: "code" } : {}) },
    message: { schema: schemas.message },
  });
  const unmade = (resource: Resource | undefined): string | undefined => {
    const example = resource === undefined ? undefined : exampleOf(resource);

    return example?.kind === "none"
      ? example.diagnostics.flatMap((one) => one.path ?? [])[0]
      : undefined;
  };
  const without = (schema: JsonSchema, field: string | undefined): JsonSchema =>
    field === undefined
      ? schema
      : {
          ...schema,
          properties: Object.fromEntries(
            Object.entries((schema["properties"] ?? {}) as JsonSchema).filter(
              ([name]) => name !== field,
            ),
          ),
          required: ((schema["required"] ?? []) as readonly string[]).filter(
            (name) => name !== field,
          ),
        };
  const [inThread, inMessage] = [unmade(thread), unmade(message)];

  return tries === 0 || (inThread === undefined && inMessage === undefined)
    ? schemas
    : exemplified(
        { thread: without(schemas.thread, inThread), message: without(schemas.message, inMessage) },
        coded,
        tries - 1,
      );
};

/**
 * Two resources with any fields, the second pointing at the first and now
 * and then at itself, each open to anyone or kept by a rule drawn from every
 * kind of rule there is, behind a sign-in or a role.
 */
const anyServed: Gen<Served> = (seed, size) => {
  const pick = <T>(values: readonly [T, ...T[]], part: number): T =>
    oneOf(values)(derive(seed, part), size);
  const pointer = pick(POINTERS, 2);
  const again = sometimes(50)(derive(seed, 3), size);
  // What a run takes is narrower than every pairing of these, and each
  // choice below stays inside it: a rule needs a caller, so nothing open to
  // anyone has one. A key its client chooses tells of the records it is
  // taken by, so a thread with a rule has a key the server makes. What points
  // at a thread that is somebody's says whose it is itself. And a role is
  // asked to read a thread only where every thread is every reader's, so
  // that nobody who may write a message is told of a thread they may not read.
  const threadOpen = sometimes(20)(derive(seed, 4), size);
  const threadRule = threadOpen ? "all" : pick<Rule>(["list", "list", "stamp", "all"], 5);
  const messageOpen = threadRule === "all" && sometimes(20)(derive(seed, 6), size);
  // Through the thread only where a thread is somebody's: a run refuses a
  // rule that reads as one that hides records and hides none.
  const messageRule = messageOpen
    ? "all"
    : threadRule === "all"
      ? pick<Rule>(["list", "stamp", "all"], 7)
      : pick<Rule>(["pointer", "pointer", "list", "stamp", "all"], 7);
  const coded = threadRule === "all" && sometimes(40)(derive(seed, 1), size);

  const stated = {
    thread: withFields(sendable(anySchema(derive(seed, 8), size)), "Thread", {
      ...awkward(derive(seed, 9), size),
      ...(coded ? { code: { type: "string", minLength: 1, maxLength: 40 } } : {}),
      ...(threadOpen ? {} : { [MEMBERS]: A_LIST, [OWNER]: A_STAMP }),
    }),
    message: withFields(sendable(anySchema(derive(seed, 10), size)), "Message", {
      ...awkward(derive(seed, 11), size),
      [pointer]: coded
        ? { type: "string", maxLength: 40, "x-formation-references": "Thread" }
        : { type: "string", format: "uuid", "x-formation-references": "Thread" },
      ...(messageOpen ? {} : { [SHARED]: A_LIST, [AUTHOR]: A_STAMP }),
      ...(again
        ? {
            [AGAIN]: {
              type: ["string", "null"],
              format: "uuid",
              "x-formation-references": "Message",
            },
          }
        : {}),
    }),
  };

  return {
    ...exemplified(stated, coded),
    kept: {
      thread: {
        open: threadOpen,
        role: threadRule === "all" && sometimes(40)(derive(seed, 12), size),
        rule: threadRule,
        operations: pick(SERVED_OPERATIONS, 13),
      },
      message: {
        open: messageOpen,
        role: sometimes(40)(derive(seed, 14), size),
        rule: messageRule,
        operations: pick(SERVED_OPERATIONS, 15),
      },
    },
    pointer,
    again,
    coded,
    reads: sometimes(50)(derive(seed, 16), size),
  };
};

/** The field a rule is stated by, for each resource. */
const ruledBy = (served: Served, name: "thread" | "message"): string | undefined => {
  const fields: Readonly<Record<Rule, string | undefined>> =
    name === "thread"
      ? { list: MEMBERS, stamp: OWNER, pointer: undefined, all: undefined }
      : { list: SHARED, stamp: AUTHOR, pointer: served.pointer, all: undefined };

  return fields[served.kept[name].rule];
};

const servedConfig = (served: Served): ProjectConfig => ({
  server: {
    api: "hono",
    db: "postgres",
    client: "fetch",
    auth: "oidc",
    out: "src/resources",
    app: "src/app.ts",
    openapi: "/openapi.json",
    // What Node asks of an import it is to follow without a bundler.
    imports: "js",
    graphql: "graph",
    ...(served.reads ? { audit: "reads-and-writes" } : {}),
  },
  resources: (["thread", "message"] as const).map((name) => {
    const { open, role, rule: kind, operations } = served.kept[name];
    const rule = ruledBy(served, name);
    // Whoever may read may write, for a message: one that names a record its
    // writer may not read would tell them that it is there.
    const reading = role ? ["reader"] : "signed-in";

    return {
      schema: `schemas/${name}.json`,
      ...(name === "thread" && served.coded ? { key: "code" } : {}),
      ...(operations === undefined ? {} : { operations }),
      access: open
        ? { read: "anyone", write: "anyone" }
        : { read: reading, write: name === "message" ? reading : "signed-in" },
      // Said aloud where every record is everyone's, as a run asks of a
      // resource that points at one with a rule. A write goes by the record's
      // own field, or by none: not by the record it points at.
      ...(open
        ? {}
        : {
            records: { read: rule ?? "all", write: kind === "pointer" ? "all" : (rule ?? "all") },
          }),
    };
  }),
});

type Sent = Readonly<{ status: number; body: unknown; challenge: string | null }>;

type Entry = Readonly<Record<string, unknown>>;

/** A generated project, running: a way to ask it, what it puts on record, and how often its storage was asked. */
type Running = Readonly<{
  served: Served;
  resources: readonly Resource[];
  schema: GraphSchema;
  definitions: readonly Definition[];
  /** A request as a caller, by the name they send, or as nobody. */
  ask: (caller: string | undefined, path: string, body?: unknown, type?: string) => Promise<Sent>;
  /** A request by any method, with what it says of the version it means to write over. */
  send: (
    caller: string | undefined,
    method: string,
    path: string,
    body?: unknown,
    ifMatch?: string,
  ) => Promise<Sent>;
  /** A query, as a caller. */
  query: (caller: string | undefined, query: string) => Promise<Sent>;
  entries: Entry[];
  storage: { calls: number };
  /** The body that creates an example of a resource, by the resource's name. */
  example: (resource: string) => Readonly<Record<string, unknown>>;
}>;

/** The four who ask: two who hold the role, one signed in without it, and nobody. */
const CALLERS = ["ada", "eve", "bob", undefined] as const;

const KNOWN: Readonly<Record<string, unknown>> = {
  ada: { kind: "identified", subject: "ada", roles: ["reader"] },
  eve: { kind: "identified", subject: "eve", roles: ["reader"] },
  bob: { kind: "identified", subject: "bob", roles: [] },
};

type Loaded = Readonly<Record<string, unknown>>;

/**
 * A project, generated and loaded, or nothing where it is one a run refuses.
 * `changed` is what is done to the text of the module that answers queries
 * before it is compiled, which is how a fault is planted in it.
 */
const running = async (
  served: Served,
  changed: (text: string) => string = (text) => text,
): Promise<Running | undefined> => {
  const root = mkdtempSync(join(directory, "project-"));

  mkdirSync(join(root, "schemas"));
  writeFileSync(join(root, "schemas/thread.json"), JSON.stringify(served.thread));
  writeFileSync(join(root, "schemas/message.json"), JSON.stringify(served.message));

  const outcome = await generateProject(servedConfig(served), root);

  rmSync(root, { recursive: true, force: true });

  if (outcome.kind !== "ok") return undefined;

  const folder = mkdtempSync(join(runDirectory, "run-"));
  const files = outcome.value.files.filter((file) => file.path.endsWith(".ts"));

  files.forEach((file) => {
    const path = join(folder, file.path.replace(/\.ts$/, ".js"));

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      ts.transpileModule(
        file.path.endsWith("graphql/graph.ts") ? changed(file.content) : file.content,
        {
          fileName: file.path,
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        },
      ).outputText,
    );
  });

  const load = async (path: string): Promise<Loaded> =>
    (await import(/* @vite-ignore */ pathToFileURL(join(folder, path)).href)) as Loaded;
  const app = await load("src/app.js");

  // A record that holds what only the app can fill in (a field no client
  // sends and no rule fills) is stored through a function the app hands its
  // repositories. Nothing here has one to hand over for a schema made at
  // random, so such a project is not one this asks.
  if ((app["memoryRepositories"] as (...given: readonly unknown[]) => unknown).length > 0) {
    return undefined;
  }
  const resources = resourcesOf({
    thread: {
      schema: served.thread,
      ...(served.coded ? { key: "code" } : {}),
      ...(served.kept.thread.operations === undefined
        ? {}
        : { operations: served.kept.thread.operations }),
    },
    message: {
      schema: served.message,
      ...(served.kept.message.operations === undefined
        ? {}
        : { operations: served.kept.message.operations }),
    },
  });
  const made = written(resources);

  // A record is made from the project's own example of it, and a schema may
  // be one no example can be made for (the run says which). Such a project
  // has nothing to ask about.
  const exampled = resources.every((resource) =>
    files.some((file) => file.path === `src/resources/${resource.slug}/example.ts`),
  );

  if (made === undefined || !exampled) return undefined;

  const examples = await Promise.all(
    resources.map(async (resource) => {
      const module = await load(`src/resources/${resource.slug}/example.js`);
      const [example] = Object.entries(module).flatMap(([name, value]) =>
        name.endsWith("Example")
          ? [value as Readonly<{ create: Readonly<Record<string, unknown>> }>]
          : [],
      );

      return [resource.name, example?.create ?? {}] as const;
    }),
  );
  const storage = { calls: 0 };
  const entries: Entry[] = [];
  // Every call of every repository, counted: a request refused at a limit
  // has to have made none.
  const counted = Object.fromEntries(
    Object.entries((app["memoryRepositories"] as () => Loaded)()).map(([name, repository]) => [
      name,
      Object.fromEntries(
        Object.entries(repository as Loaded).map(([method, held]) => [
          method,
          typeof held === "function"
            ? (...given: readonly unknown[]): unknown => {
                storage.calls += 1;

                return (held as (...given: readonly unknown[]) => unknown)(...given);
              }
            : held,
        ]),
      ),
    ]),
  );
  const hono = (
    app["createApp"] as (
      repositories: unknown,
      info: unknown,
      identify: unknown,
      audit: unknown,
    ) => Readonly<{ request: (path: string, init?: RequestInit) => Promise<Response> }>
  )(
    counted,
    undefined,
    async (header: (name: string) => string | undefined) =>
      KNOWN[header("authorization") ?? ""] ?? { kind: "anonymous" },
    (entry: Entry) => {
      entries.push(entry);
    },
  );
  const asked = async (
    caller: string | undefined,
    method: string,
    path: string,
    body: unknown,
    headers: Readonly<Record<string, string>>,
  ): Promise<Sent> => {
    const answer = await hono.request(path, {
      method,
      headers: { ...(caller === undefined ? {} : { authorization: caller }), ...headers },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const text = await answer.text();

    return {
      status: answer.status,
      body: text.startsWith("{") || text.startsWith("[") ? (JSON.parse(text) as unknown) : text,
      challenge: answer.headers.get("www-authenticate"),
    };
  };

  const ask: Running["ask"] = (caller, path, body, type = "application/json") =>
    asked(
      caller,
      body === undefined ? "GET" : "POST",
      path,
      body,
      body === undefined ? {} : { "content-type": type },
    );

  return {
    served,
    resources,
    schema: made.schema,
    definitions: definitionsOf(made.text),
    ask,
    send: (caller, method, path, body, ifMatch) =>
      asked(caller, method, path, body, {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(ifMatch === undefined ? {} : { "if-match": ifMatch }),
      }),
    query: (caller, query) => ask(caller, "/graphql", { query }),
    entries,
    storage,
    example: (resource) => Object.fromEntries(examples)[resource] ?? {},
  };
};

/** The records a case asks about, by the resource's name: the keys of those there are, and one of none. */
type Keys = Readonly<Record<string, readonly string[]>>;

const NO_SUCH = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

/**
 * A thread of Ada's and one of Eve's, and three messages: Ada's in her thread,
 * Eve's in hers, and one of Eve's in her thread that she shares with Ada and
 * that answers her other. So under most rules there is a record each of them
 * is not given, a message one is given that points at a thread she is not,
 * and one that points at a message she is not.
 */
const peopled = async (project: Running, round = ""): Promise<Keys> => {
  const { served, resources, ask } = project;
  const [thread, message] = resources;

  if (thread === undefined || message === undefined) return {};

  const made = async (
    caller: string,
    resource: Resource,
    fields: Readonly<Record<string, unknown>>,
  ): Promise<string> => {
    const answer = await ask(caller, `/${resource.slug}`, {
      ...project.example(resource.name),
      ...fields,
    });

    if (answer.status !== 201) {
      throw new Error(
        `a ${resource.name} was not made (${answer.status}): ${JSON.stringify(answer.body)}`,
      );
    }

    return String((answer.body as Readonly<Record<string, unknown>>)[resource.key.name]);
  };
  const aThread = (who: string): Promise<string> =>
    made(who, thread, {
      ...(served.coded ? { code: `T-${who}${round}` } : {}),
      ...(served.kept.thread.open ? {} : { [MEMBERS]: [who] }),
    });
  const aMessage = (
    who: string,
    inThread: string,
    shared: readonly string[],
    answers: string | null,
  ): Promise<string> =>
    made(who, message, {
      [served.pointer]: inThread,
      ...(served.kept.message.open ? {} : { [SHARED]: shared }),
      ...(served.again ? { [AGAIN]: answers } : {}),
    });
  const adas = await aThread("ada");
  const eves = await aThread("eve");
  const hers = await aMessage("ada", adas, ["ada"], null);
  const theirs = await aMessage("eve", eves, ["eve"], null);
  const shared = await aMessage("eve", eves, ["ada", "eve"], theirs);

  return {
    [thread.name]: [adas, eves, served.coded ? "T-nobody" : NO_SUCH],
    [message.name]: [hers, theirs, shared, NO_SUCH],
  };
};

// ---- What the routes say, as what the graph has to ---------------------------------

/** What a query has to answer, worked out from the routes: the value, and the error of each field that was refused. */
type Expected = Readonly<{
  value: unknown;
  errors: readonly Readonly<{ path: string; extensions: unknown }>[];
  /** How many times the routes said a record was not there, or not the caller's. */
  kept: number;
}>;

const nothingWrong = (value: unknown): Expected => ({ value, errors: [], kept: 0 });

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A type's fields as a selection that asks for every one of them, however deep, and once for the record each points at. */
const selectionOf = (project: Running, type: string, followed: boolean): string => {
  const { definitions, schema } = project;

  return (definitions.find((one) => one.name === type)?.members ?? [])
    .flatMap((member) => {
      const follow = schema.follows.find((one) => one.type === type && one.name === member.name);

      if (follow !== undefined) {
        // The record pointed at, with its own fields and no further: a
        // message that answers a message would otherwise never end.
        return followed ? [] : [`${member.name} { ${selectionOf(project, member.of, true)} }`];
      }

      return definitions.some((one) => one.name === member.of && one.kind === TYPE)
        ? [`${member.name} { ${selectionOf(project, member.of, followed)} }`]
        : [member.name];
    })
    .join(" ");
};

/**
 * One record as the routes answered it, as the graph has to answer the
 * selection `selectionOf` asks: each field the schema has, null where the
 * record has none, and for a field that points at a record, what the routes
 * answer the same caller for that record.
 */
const projected = async (
  project: Running,
  caller: string | undefined,
  record: unknown,
  type: string,
  path: string,
  followed: boolean,
): Promise<Expected> => {
  const { definitions, schema, resources, ask } = project;

  if (Array.isArray(record)) {
    const each = await record.reduce<Promise<readonly Expected[]>>(
      async (before, one, at) => [
        ...(await before),
        await projected(project, caller, one, type, `${path}.${at}`, followed),
      ],
      Promise.resolve([]),
    );

    return {
      value: each.map((one) => one.value),
      errors: each.flatMap((one) => one.errors),
      kept: each.reduce((sum, one) => sum + one.kept, 0),
    };
  }
  if (!isObject(record)) return nothingWrong(null);

  const members = definitions.find((one) => one.name === type)?.members ?? [];
  const fields = await members.reduce<Promise<readonly (readonly [string, Expected])[]>>(
    async (before, member) => {
      const so = await before;
      const follow = schema.follows.find((one) => one.type === type && one.name === member.name);
      const at = `${path}.${member.name}`;

      if (follow !== undefined) {
        if (followed) return so;

        const key = record[follow.by];
        const target = resources.find((one) => one.name === follow.resource);

        if ((typeof key !== "string" && typeof key !== "number") || target === undefined) {
          return [...so, [member.name, nothingWrong(null)] as const];
        }

        const answer = await ask(caller, `/${target.slug}/${encodeURIComponent(String(key))}`);

        return [
          ...so,
          [
            member.name,
            answer.status === 200
              ? await projected(project, caller, answer.body, member.of, at, true)
              : answer.status === 404
                ? { value: null, errors: [], kept: 1 }
                : { value: null, errors: [{ path: at, extensions: answer.body }], kept: 0 },
          ] as const,
        ];
      }

      const held = schema.versions.some((one) => one.type === type && one.name === member.name)
        ? versionIn(record)
        : record[member.name];

      return [
        ...so,
        [
          member.name,
          definitions.some((one) => one.name === member.of && one.kind === TYPE)
            ? await projected(project, caller, held ?? null, member.of, at, followed)
            : nothingWrong(held ?? null),
        ] as const,
      ];
    },
    Promise.resolve([]),
  );

  return {
    value: Object.fromEntries(fields.map(([name, one]) => [name, one.value])),
    errors: fields.flatMap(([, one]) => one.errors),
    kept: fields.reduce((sum, [, one]) => sum + one.kept, 0),
  };
};

/**
 * A record's version as the routes send it, worked out here from the record:
 * FNV-1a in 64 bits over it as JSON. Written a second time on purpose.
 */
const versionIn = (record: unknown): string =>
  `"${[...new TextEncoder().encode(JSON.stringify(record))]
    .reduce(
      (hash, byte) => BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n),
      0xcbf29ce484222325n,
    )
    .toString(16)
    .padStart(16, "0")}"`;

/** What an entry says, without what is a request's own: its id, and where it came from. */
const saidOf = (entries: readonly Entry[]): readonly string[] =>
  entries
    .map(({ request: _request, peer: _peer, claimed: _claimed, ...entry }) => JSON.stringify(entry))
    .sort();

/** How often each thing was seen, so that a law that compared nothing says so. */
type Seen = Readonly<{
  compared: number;
  refused: number;
  unidentified: number;
  kept: number;
  records: number;
  entries: number;
}>;

const NOTHING_SEEN: Seen = {
  compared: 0,
  refused: 0,
  unidentified: 0,
  kept: 0,
  records: 0,
  entries: 0,
};

type Verdict = Readonly<{ faults: readonly string[]; seen: Seen }>;

/**
 * What is wrong with what the graph answers one caller for one field of
 * `Query`, put beside what the routes answer them: the value, the error of
 * every field that was refused, what to come back with, and what went on
 * record.
 */
const answerFaults = async (
  project: Running,
  caller: string | undefined,
  root: GraphSchema["query"][number],
  key: string | undefined,
): Promise<Verdict> => {
  const { resources, ask, query, entries } = project;
  const resource = resources.find((one) => one.name === root.resource);

  if (resource === undefined)
    return { faults: [`no resource for ${root.name}`], seen: NOTHING_SEEN };

  const selection = selectionOf(project, resource.name, false);
  const document =
    key === undefined
      ? `{ asked: ${root.name}(limit: 20) { items { ${selection} } total } }`
      : `{ asked: ${root.name}(id: ${JSON.stringify(key)}) { ${selection} } }`;

  entries.length = 0;

  // The routes first: the page or the record, and then each record pointed at.
  const routed = await ask(
    caller,
    key === undefined
      ? `/${resource.slug}?limit=20`
      : `/${resource.slug}/${encodeURIComponent(key)}`,
  );
  const page = isObject(routed.body) ? routed.body : {};
  const expected: Expected =
    routed.status !== 200
      ? routed.status === 404 && key !== undefined
        ? { value: null, errors: [], kept: 1 }
        : { value: null, errors: [{ path: "asked", extensions: routed.body }], kept: 0 }
      : key === undefined
        ? await (async (): Promise<Expected> => {
            const items = await projected(
              project,
              caller,
              page["items"],
              resource.name,
              "asked.items",
              false,
            );

            return { ...items, value: { items: items.value, total: page["total"] } };
          })()
        : await projected(project, caller, routed.body, resource.name, "asked", false);
  const routedEntries = saidOf(entries.splice(0));
  const answer = await query(caller, document);
  const written = entries.splice(0);
  const body = isObject(answer.body) ? answer.body : {};
  const errors = (Array.isArray(body["errors"]) ? (body["errors"] as readonly Entry[]) : [])
    .map((error) => ({
      path: (Array.isArray(error["path"]) ? error["path"] : []).join("."),
      extensions: error["extensions"],
    }))
    .sort((one, other) => (one.path < other.path ? -1 : one.path > other.path ? 1 : 0));
  const wanted = [...expected.errors].sort((one, other) =>
    one.path < other.path ? -1 : one.path > other.path ? 1 : 0,
  );
  const who = caller ?? "nobody";
  const about = `${who} asking ${document.slice(0, 60)}`;
  const differs = (left: unknown, right: unknown): boolean =>
    JSON.stringify(left) !== JSON.stringify(right);
  // The graph asks for a record once however many fields point at it, and
  // the routes were asked here once for each: the same entries, each once.
  const once = [...new Set(routedEntries)];

  return {
    faults: [
      ...(answer.status === 200
        ? []
        : [`${about}: answered ${answer.status}, ${JSON.stringify(answer.body).slice(0, 300)}`]),
      ...(answer.status === 200 &&
      differs((body["data"] as Entry | undefined)?.["asked"], expected.value)
        ? [
            `${about}: the routes give ${JSON.stringify(expected.value).slice(0, 400)} and the graph ${JSON.stringify((body["data"] as Entry | undefined)?.["asked"]).slice(0, 400)}`,
          ]
        : []),
      ...(answer.status === 200 && differs(errors, wanted)
        ? [
            `${about}: the routes refuse ${JSON.stringify(wanted).slice(0, 300)} and the graph ${JSON.stringify(errors).slice(0, 300)}`,
          ]
        : []),
      // Told what to come back with exactly where a route says who is asking
      // could not be told.
      ...(routed.status === 401 && answer.challenge !== routed.challenge
        ? [
            `${about}: the route says to come back with ${String(routed.challenge)} and the graph ${String(answer.challenge)}`,
          ]
        : []),
      ...(differs(saidOf(written), once)
        ? [
            `${about}: the routes put on record ${JSON.stringify(once)} and the graph ${JSON.stringify(saidOf(written))}`,
          ]
        : []),
      // One request, whatever it asked.
      ...(new Set(written.map((entry) => entry["request"])).size > 1
        ? [`${about}: its entries are under more than one request`]
        : []),
    ],
    seen: {
      compared: 1,
      refused: routed.status === 403 ? 1 : 0,
      unidentified: routed.status === 401 ? 1 : 0,
      kept: expected.kept,
      records:
        routed.status === 200
          ? key === undefined
            ? (page["items"] as readonly unknown[]).length
            : 1
          : 0,
      entries: written.length,
    },
  };
};

const seenTogether = (one: Seen, other: Seen): Seen => ({
  compared: one.compared + other.compared,
  refused: one.refused + other.refused,
  unidentified: one.unidentified + other.unidentified,
  kept: one.kept + other.kept,
  records: one.records + other.records,
  entries: one.entries + other.entries,
});

/** Every field of `Query`, asked as each caller: a list once, and a record by each key there is and one there is not. */
const servedFaults = async (project: Running, keys: Keys): Promise<Verdict> => {
  const asked = CALLERS.flatMap((caller) =>
    project.schema.query.flatMap((root) =>
      root.operation === "list"
        ? [{ caller, root, key: undefined as string | undefined }]
        : (keys[root.resource] ?? []).map((key) => ({ caller, root, key })),
    ),
  );

  // One after another: what goes on record is read off between two requests.
  return asked.reduce<Promise<Verdict>>(
    async (before, { caller, root, key }) => {
      const so = await before;
      const next = await answerFaults(project, caller, root, key);

      return { faults: [...so.faults, ...next.faults], seen: seenTogether(so.seen, next.seen) };
    },
    Promise.resolve({ faults: [], seen: NOTHING_SEEN }),
  );
};

// ---- A write, by a route and by the graph -------------------------------------------

/** How often each thing was seen of a write, for the same reason as `Seen`. */
type Tally = Readonly<Record<"written" | "missing" | "unidentified" | "refused" | "stale", number>>;

const NO_TALLY: Tally = { written: 0, missing: 0, unidentified: 0, refused: 0, stale: 0 };

/** What a status counts as. One that is here under no name is a write refused for what it holds. */
const TALLIED: Readonly<Record<number, keyof Tally>> = {
  200: "written",
  201: "written",
  204: "written",
  401: "unidentified",
  403: "refused",
  404: "missing",
  412: "stale",
};

const METHODS = { create: "POST", update: "PUT", revise: "PATCH", remove: "DELETE" } as const;

/** A value less what an input of the document has no field for, so that both ways can be sent the rest. */
const sayableAs = (definitions: readonly Definition[], input: string, value: unknown): unknown => {
  const members = definitions.find((one) => one.name === input && one.kind === INPUT)?.members;

  return members === undefined
    ? value
    : Array.isArray(value)
      ? value.map((one: unknown) => sayableAs(definitions, input, one))
      : isObject(value)
        ? Object.fromEntries(
            members
              .filter((member) => Object.hasOwn(value, member.name))
              .map((member) => [
                member.name,
                sayableAs(definitions, member.of, value[member.name]),
              ]),
          )
        : value;
};

/**
 * What is wrong with one write asked of the graph, put beside the same write
 * asked of its route: `at` says which of the records a round of `peopled`
 * makes. Two rounds are made, one for each way, and a key of either is read
 * as its place in the round.
 */
const writeAgainstRoute = async (
  project: Running,
  root: GraphSchema["mutation"][number],
  caller: string | undefined,
  at: number,
  ifMatch: string | undefined,
  round: string,
): Promise<Readonly<{ faults: readonly string[]; tally: Tally }>> => {
  const { served, resources, definitions, ask, send, entries } = project;
  const resource = resources.find((one) => one.name === root.resource);

  if (resource === undefined) return { faults: [`no resource for ${root.name}`], tally: NO_TALLY };

  const [routed, graphed] = [
    await peopled(project, `${round}r`),
    await peopled(project, `${round}g`),
  ];
  const input = `${resource.name}${root.operation === "revise" ? "Changes" : "Input"}`;
  const bodyFor = (keys: Keys): unknown => {
    const thread = keys["Thread"]?.[0];
    const own: Readonly<Record<string, unknown>> =
      resource.name === "Thread"
        ? {
            ...(served.coded ? { code: `T-new${thread ?? ""}` } : {}),
            ...(served.kept.thread.open ? {} : { [MEMBERS]: ["ada", "eve"] }),
          }
        : {
            [served.pointer]: thread,
            ...(served.kept.message.open ? {} : { [SHARED]: ["ada"] }),
            ...(served.again ? { [AGAIN]: null } : {}),
          };
    // A revise is sent the fields that change, and the other two all of them.
    const whole = root.operation === "revise" ? own : { ...project.example(resource.name), ...own };

    return root.operation === "remove" ? undefined : sayableAs(definitions, input, whole);
  };
  const keyIn = (keys: Keys): string => keys[resource.name]?.[at] ?? NO_SUCH;
  const said = (value: unknown, keys: Keys, made?: string): string =>
    [...Object.values(keys).flat(), ...(made === undefined ? [] : [made])]
      .filter((key) => key !== NO_SUCH && key !== "T-nobody")
      .reduce(
        (text, key, place) => text.split(key).join(`<${place}>`),
        JSON.stringify(value) ?? "nothing",
      )
      // A version is made of the keys in the record too.
      .replace(/"\\"[0-9a-f]{16}\\""/g, "<version>");
  /** What is held under a key, as the first of those who may read it is told. */
  const stored = async (key: string): Promise<unknown> => {
    const [ada, eve] = [
      await ask(
        "ada",
        `/${resource.slug}${supports(resource, "read") ? `/${encodeURIComponent(key)}` : "?limit=200"}`,
      ),
      await ask(
        "eve",
        `/${resource.slug}${supports(resource, "read") ? `/${encodeURIComponent(key)}` : "?limit=200"}`,
      ),
    ];
    const found = (answer: Sent): unknown =>
      supports(resource, "read")
        ? answer.status === 200
          ? answer.body
          : undefined
        : (
            (isObject(answer.body) ? answer.body["items"] : undefined) as
              readonly Readonly<Record<string, unknown>>[] | undefined
          )?.find((one) => String(one[resource.key.name]) === key);

    return found(ada) ?? found(eve);
  };
  const madeKey = (record: unknown): string | undefined =>
    root.operation === "create" && isObject(record) && Object.hasOwn(record, resource.key.name)
      ? String(record[resource.key.name])
      : undefined;

  entries.length = 0;

  const byRoute = await send(
    caller,
    METHODS[root.operation],
    `/${resource.slug}${root.operation === "create" ? "" : `/${encodeURIComponent(keyIn(routed))}`}`,
    bodyFor(routed),
    ifMatch,
  );
  const routeEntries = saidOf(entries.splice(0));
  const selection =
    root.operation === "remove" ? "" : ` { ${selectionOf(project, resource.name, true)} }`;
  const [takes, handed] = [
    [
      ...(root.operation === "create" ? [] : ["$id: ID!"]),
      ...(root.operation === "remove" ? [] : [`$input: ${input}!`]),
      ...(root.operation === "create" ? [] : ["$ifMatch: String"]),
    ],
    [
      ...(root.operation === "create" ? [] : ["id: $id"]),
      ...(root.operation === "remove" ? [] : ["input: $input"]),
      ...(root.operation === "create" ? [] : ["ifMatch: $ifMatch"]),
    ],
  ];
  const byGraph = await ask(caller, "/graphql", {
    query: `mutation (${takes.join(", ")}) { asked: ${root.name}(${handed.join(", ")})${selection} }`,
    variables: {
      ...(root.operation === "create" ? {} : { id: keyIn(graphed), ifMatch }),
      ...(root.operation === "remove" ? {} : { input: bodyFor(graphed) }),
    },
  });
  const graphEntries = saidOf(entries.splice(0));
  const body = isObject(byGraph.body) ? byGraph.body : {};
  const answered = (body["data"] as Entry | undefined)?.["asked"];
  const [refusal] = (body["errors"] ?? []) as readonly Entry[];
  const [routeKey, graphKey] = [madeKey(byRoute.body), madeKey(answered)];
  const wanted =
    byRoute.status === 200 || byRoute.status === 201
      ? (await projected(project, caller, byRoute.body, resource.name, "asked", true)).value
      : byRoute.status === 204
        ? true
        : null;
  const [routeHolds, graphHolds] = [
    await stored(routeKey ?? keyIn(routed)),
    await stored(graphKey ?? keyIn(graphed)),
  ];
  const pairs: readonly (readonly [string, string, string])[] = [
    ["is answered", said(wanted, routed, routeKey), said(answered, graphed, graphKey)],
    [
      "is refused",
      byRoute.status >= 400 && byRoute.status !== 404 ? said(byRoute.body, routed) : "nothing",
      said(refusal?.["extensions"], graphed),
    ],
    ["stores", said(routeHolds, routed, routeKey), said(graphHolds, graphed, graphKey)],
    [
      "is on record as",
      said(routeEntries, routed, routeKey),
      said(graphEntries, graphed, graphKey),
    ],
    ["comes back with", String(byRoute.challenge), String(byGraph.challenge)],
    ["has a status", "200", String(byGraph.status)],
  ];
  const tallied = TALLIED[byRoute.status];

  entries.length = 0;

  return {
    faults: [
      ...pairs.flatMap(([what, route, graph]) =>
        route === graph
          ? []
          : [
              `${root.name} by ${caller ?? "nobody"} ${what} ${route.slice(0, 400)} by its route, and ${graph.slice(0, 400)} by the graph`,
            ],
      ),
      ...(routeEntries.length === 1
        ? []
        : [`${root.name} by its route is on record ${routeEntries.length} times`]),
    ],
    tally: tallied === undefined ? NO_TALLY : { ...NO_TALLY, [tallied]: 1 },
  };
};

/** Every field of `Mutation`, asked as each caller, of each record there is and one there is not. */
const writtenFaults = async (
  project: Running,
): Promise<Readonly<{ faults: readonly string[]; tally: Tally }>> => {
  const cases = project.schema.mutation.flatMap((root) =>
    CALLERS.flatMap((caller) =>
      root.operation === "create"
        ? [{ root, caller, at: 0, ifMatch: undefined as string | undefined }]
        : [
            ...(root.resource === "Thread" ? [0, 1, 2] : [0, 1, 2, 3]).map((at) => ({
              root,
              caller,
              at,
              ifMatch: undefined as string | undefined,
            })),
            { root, caller, at: 0, ifMatch: '"0000000000000000"' as string | undefined },
          ],
    ),
  );

  return cases.reduce<Promise<Readonly<{ faults: readonly string[]; tally: Tally }>>>(
    async (before, { root, caller, at, ifMatch }, place) => {
      const so = await before;
      const next = await writeAgainstRoute(project, root, caller, at, ifMatch, `-${place}`);

      return {
        faults: [...so.faults, ...next.faults],
        tally: {
          written: so.tally.written + next.tally.written,
          missing: so.tally.missing + next.tally.missing,
          unidentified: so.tally.unidentified + next.tally.unidentified,
          refused: so.tally.refused + next.tally.refused,
          stale: so.tally.stale + next.tally.stale,
        },
      };
    },
    Promise.resolve({ faults: [], tally: NO_TALLY }),
  );
};

// ---- The limits --------------------------------------------------------------------

/**
 * What is wrong with how a project holds its limits: each request that is
 * over one, or is not a query at all, has to be refused with the status and
 * the words it is refused with everywhere, and before storage is asked
 * anything.
 */
const limitFaults = async (project: Running): Promise<readonly string[]> => {
  const { schema, ask, query, storage } = project;
  const list = schema.query.find((root) => root.operation === "list");
  const read = schema.query.find((root) => root.operation === "read");
  const write = schema.mutation.find((root) => root.operation === "create");
  const one = `{ __typename }`;
  // 202 records by their keys, which is one read more than a request may make.
  const reads =
    read === undefined
      ? undefined
      : `{ ${Array.from({ length: 202 }, (_, at) => `a${at}: ${read.name}(id: "x") { __typename }`).join(" ")} }`;
  const refusals: readonly (readonly [string, () => Promise<Sent>, number, string])[] = [
    [
      "a query 13 fields deep",
      () => query("ada", `{ x${" { x".repeat(12)}${" }".repeat(13)}`),
      422,
      "Goes more than 12 fields deep",
    ],
    // No field at all, and so no depth: fragments written where they stand,
    // one inside the other, which everything that follows a document goes a
    // call deeper for each of.
    [
      "13 fragments written inside one another",
      () => query("ada", `{ ${"... { ".repeat(13)}__typename${" }".repeat(13)} }`),
      422,
      "Has more than 12 fragments written inside one another",
    ],
    [
      "a query of 8,001 characters",
      () => query("ada", one.padEnd(8_001, " ")),
      422,
      "Must be at most 8000 characters",
    ],
    [
      "a query about the schema",
      () => query("ada", `{ __schema { types { name } } }`),
      422,
      "Asks the schema about itself, which this service does not answer",
    ],
    [
      "a query through a fragment about a type",
      () => query("ada", `{ ...F } fragment F on Query { __type(name: "Thread") { name } }`),
      422,
      "Asks the schema about itself, which this service does not answer",
    ],
    // Whether it can write at all or not: nothing is followed.
    [
      "a subscription",
      () => query("ada", `subscription { __typename }`),
      422,
      schema.mutation.length > 0
        ? "Only a query or a mutation is answered here"
        : "Only a query is answered here",
    ],
    ...(write === undefined
      ? []
      : [
          [
            "11 writes",
            () =>
              query(
                "ada",
                `mutation { ${Array.from({ length: 11 }, (_, at) => `w${at}: ${write.name}(input: {}) { __typename }`).join(" ")} }`,
              ),
            422,
            "Asks for more than 10 writes",
          ] as const,
        ]),
    ["a list of queries", () => ask("ada", "/graphql", [{ query: one }]), 422, "A list of queries"],
    [
      "a body that is not said to be JSON",
      () => ask("ada", "/graphql", { query: one }, "text/plain"),
      415,
      "unsupported_media_type",
    ],
    ["a GET", () => ask("ada", `/graphql?query=${encodeURIComponent(one)}`), 404, ""],
    ...(list === undefined
      ? []
      : [
          [
            "a page of 200 with 50 fields of each record",
            () =>
              query("ada", `{ ${list.name}(limit: 200) { items { ${"__typename ".repeat(50)}} } }`),
            422,
            "Asks for more than 10000 fields in all",
          ] as const,
          // Ten lists are as many as a request may ask. Nine pages are 9 fields,
          // 9 times 200 records and 9 totals, which is 1,818, and the tenth is
          // its 202 and 41 fields of each record: 10,220 in all, and 8,220 were
          // the records of a page not counted where nothing is asked of them.
          [
            "10 pages of 200, with nothing asked of the records of nine",
            () =>
              query(
                "ada",
                `{ ${Array.from({ length: 9 }, (_, at) => `p${at}: ${list.name}(limit: 200) { total }`).join(" ")} ${list.name}(limit: 200) { items { ${"__typename ".repeat(41)}} } }`,
              ),
            422,
            "Asks for more than 10000 fields in all",
          ] as const,
          [
            "11 lists",
            () =>
              query(
                "ada",
                `{ ${Array.from({ length: 11 }, (_, at) => `p${at}: ${list.name}(limit: 1) { total }`).join(" ")} }`,
              ),
            422,
            "Asks for more than 10 lists",
          ] as const,
          // Under every limit, and more than the library can follow: to say
          // whether two fields of one name may be answered as one, it writes
          // out what each is handed, a call deeper for each level, and runs
          // out of stack. That is the sender's doing, and is refused as a
          // document that does not fit, not thrown as a failure of the service.
          [
            "two lists of one name, one handed a value nested 1,500 deep",
            () =>
              query(
                "ada",
                `{ ${list.name}(limit: 1) { total } ${list.name}(limit: ${"[".repeat(1_500)}${"]".repeat(1_500)}) { total } }`,
              ),
            422,
            "Does not fit the schema",
          ] as const,
        ]),
    // Where the name is short enough for 202 of them to be a query at all.
    ...(reads === undefined || reads.length > 8_000
      ? []
      : [
          [
            `202 records by key`,
            () => query("ada", reads),
            422,
            "Asks for more than 201 reads",
          ] as const,
        ]),
  ];

  return refusals.reduce<Promise<readonly string[]>>(
    async (before, [what, send, status, words]) => {
      const so = await before;

      storage.calls = 0;

      const answer = await send();
      const text = JSON.stringify(answer.body);

      return [
        ...so,
        ...(answer.status === status
          ? []
          : [`${what} is answered ${answer.status}: ${text.slice(0, 200)}`]),
        ...(text.includes(words)
          ? []
          : [`${what} is not refused in its words: ${text.slice(0, 200)}`]),
        ...(storage.calls === 0
          ? []
          : [`${what} asked storage ${storage.calls} times before it was refused`]),
        // Nothing of the schema in a refusal: not a type of it, by name.
        ...(/ThreadPage|MessagePage|ThreadFilter|Did you mean/.test(text)
          ? [`${what} is refused in words that name the schema: ${text.slice(0, 200)}`]
          : []),
      ];
    },
    Promise.resolve([]),
  );
};

/** A project, run and asked everything: what is wrong, and how much was looked at. */
const held = async (
  served: Served,
  changed?: (text: string) => string,
): Promise<Verdict | undefined> => {
  const project = await running(served, changed);

  if (project === undefined) return undefined;

  const keys = await peopled(project);
  const answered = await servedFaults(project, keys);

  return { faults: [...answered.faults, ...(await limitFaults(project))], seen: answered.seen };
};

// Fewer than the claims about text: each is a project generated, compiled,
// loaded and asked a hundred questions twice.
const SERVED = 20;
// As many again for writes, each asked of ten records made for it.
const WRITTEN = 20;

describe("a schema that is served, beside Hono", () => {
  it("answers each caller what the routes answer them, by every field and every way to a record, and holds its limits", async () => {
    const verdicts = await casesOf(anyServed, SERVED).reduce<
      Promise<readonly (Verdict | undefined)[]>
    >(async (before, { seed, size, value }) => {
      const so = await before;
      const verdict = await held(value).catch((cause: unknown) => {
        throw new Error(
          `Could not be asked, case ${seed} (size ${size}):\n${JSON.stringify(servedConfig(value), undefined, 2)}\n\n${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`,
        );
      });

      if (verdict !== undefined && verdict.faults.length > 0) {
        throw new Error(
          `Does not hold for case ${seed} (size ${size}):\n${JSON.stringify(servedConfig(value), undefined, 2)}\n\n${verdict.faults.slice(0, 12).join("\n")}`,
        );
      }

      return [...so, verdict];
    }, Promise.resolve([]));
    const ran = verdicts.flatMap((verdict) => (verdict === undefined ? [] : [verdict.seen]));
    const seen = ran.reduce(seenTogether, NOTHING_SEEN);

    // Held against something: most projects ran, records were answered, a
    // caller was refused a list, nobody was told to sign in, a record was
    // kept from somebody who asked for it, and reads went on record.
    expect(ran.length).toBeGreaterThan(SERVED / 2);
    expect(seen.compared).toBeGreaterThan(SERVED * 10);
    expect(seen.records).toBeGreaterThan(SERVED * 4);
    expect(seen.refused).toBeGreaterThan(0);
    expect(seen.unidentified).toBeGreaterThan(0);
    expect(seen.kept).toBeGreaterThan(SERVED);
    expect(seen.entries).toBeGreaterThan(SERVED * 4);
  }, 480_000);

  it("writes what the routes write: the same answer, the same record stored and the same entry, for each caller and each write", async () => {
    const tallies = await casesOf(anyServed, WRITTEN).reduce<Promise<readonly Tally[]>>(
      async (before, { seed, size, value }) => {
        const so = await before;
        const project = await running(value);

        if (project === undefined) return so;

        const { faults: found, tally } = await writtenFaults(project);

        if (found.length > 0) {
          throw new Error(
            `Does not hold for case ${seed} (size ${size}):\n${JSON.stringify(servedConfig(value), undefined, 2)}\n\n${found.slice(0, 12).join("\n")}`,
          );
        }

        return [...so, tally];
      },
      Promise.resolve([]),
    );
    const seen = (what: keyof Tally): number => tallies.reduce((sum, one) => sum + one[what], 0);

    // Held against something: writes that were made, and each way one is refused.
    expect(tallies.length).toBeGreaterThan(WRITTEN / 2);
    expect(seen("written")).toBeGreaterThan(WRITTEN * 4);
    expect(
      (["missing", "unidentified", "refused", "stale"] as const).filter((what) => seen(what) === 0),
    ).toEqual([]);
  }, 480_000);

  it("asks storage only through the handlers: the module names a repository only to hand it to them", async () => {
    await holds(
      anyServed,
      async (served) => {
        const root = mkdtempSync(join(directory, "project-"));

        mkdirSync(join(root, "schemas"));
        writeFileSync(join(root, "schemas/thread.json"), JSON.stringify(served.thread));
        writeFileSync(join(root, "schemas/message.json"), JSON.stringify(served.message));

        const outcome = await generateProject(servedConfig(served), root);

        rmSync(root, { recursive: true, force: true });

        if (outcome.kind !== "ok") return;

        const module =
          outcome.value.files.find((file) => file.path === "src/graphql/graph.ts")?.content ?? "";
        // Every place the module reaches into the app's repositories, and
        // every place it hands one to the handlers made from it: the same
        // places, so there is none where it asks one itself.
        const reached = module.match(/\brepositories\s*[.[]/g) ?? [];
        const handed =
          module.match(/Handlers\(\s*repositories\s*(?:\.[\w$]+|\[[^\]]+\])\s*[,)]/g) ?? [];

        expect(reached.length).toBeGreaterThan(0);
        expect(handed).toHaveLength(reached.length);
      },
      SERVED,
    );
  }, 240_000);
});

describe("the law of a schema that is served can fail", () => {
  // A project in which every rule there is keeps something: a thread is its
  // members', a message is its thread's, reading a message asks a role, and
  // reads are kept.
  const strict: Served = {
    thread: {
      title: "Thread",
      type: "object",
      required: ["subject", MEMBERS, OWNER],
      properties: { subject: { type: "string" }, [MEMBERS]: A_LIST, [OWNER]: A_STAMP },
    },
    message: {
      title: "Message",
      type: "object",
      required: ["threadId", "body", SHARED, AUTHOR],
      properties: {
        threadId: { type: "string", format: "uuid", "x-formation-references": "Thread" },
        body: { type: "string" },
        [SHARED]: A_LIST,
        [AUTHOR]: A_STAMP,
        [AGAIN]: { type: ["string", "null"], format: "uuid", "x-formation-references": "Message" },
      },
    },
    kept: {
      thread: { open: false, role: false, rule: "list", operations: undefined },
      message: { open: false, role: true, rule: "list", operations: undefined },
    },
    pointer: "threadId",
    again: true,
    coded: false,
    reads: true,
  };

  const faultsWith = async (from: string | RegExp, to: string): Promise<readonly string[]> => {
    const planted = { found: false };
    const verdict = await held(strict, (text) => {
      const changed = text.replace(from, to);

      planted.found = changed !== text;

      return changed;
    });

    // A fault that was not planted would find nothing and prove nothing.
    expect(planted.found).toBe(true);

    return verdict?.faults ?? ["the project did not run"];
  };

  /** What is wrong with the project's writes once the module is changed, by the same change to its text. */
  const writesWith = async (from: string | RegExp, to: string): Promise<readonly string[]> => {
    const planted = { found: false };
    const project = await running(strict, (text) => {
      const changed = text.replace(from, to);

      planted.found = changed !== text;

      return changed;
    });

    expect(planted.found).toBe(true);

    return project === undefined
      ? ["the project did not run"]
      : (await writtenFaults(project)).faults;
  };

  it("finds nothing in the project's writes as it is generated", async () => {
    const project = await running(strict);
    const verdict = project === undefined ? undefined : await writtenFaults(project);

    expect(verdict?.faults).toEqual([]);
    expect(Math.min(...Object.values(verdict?.tally ?? { none: 0 }))).toBeGreaterThan(0);
  }, 120_000);

  it.each([
    [
      "a write asked with a role nobody gave",
      "handlers.messages.create(caller,",
      'handlers.messages.create(caller.kind === "identified" ? { ...caller, roles: ["reader"] } : caller,',
      "is refused",
    ],
    [
      "a record written past its handler",
      /handlers\.messages\.remove\(caller, key, ifMatch, arrived\)/,
      "(async () => { await repositories.messages.remove(key); return { status: 204 }; })()",
      "stores",
    ],
    [
      "a version that is not handed on",
      "ifMatch: matched(args.ifMatch),",
      "ifMatch: undefined,",
      "stores",
    ],
    [
      "a refused write answered as a record that is not there",
      "return problemOf(answer, said);",
      "return null;",
      "is refused",
    ],
    [
      "writes that are not handed the record",
      "createThreadHandlers(repositories.threads, audit)",
      "createThreadHandlers(repositories.threads)",
      "is on record as",
    ],
    [
      "a delete answered with nothing",
      "if (answer.status === 204) return true;",
      "if (answer.status === 204) return null;",
      "is answered",
    ],
  ])(
    "finds %s",
    async (_what, from, to, words) => {
      const faults = await writesWith(from, to);

      expect(faults.filter((fault) => fault.includes(words))).not.toEqual([]);
    },
    120_000,
  );

  it("finds nothing in the project as it is generated", async () => {
    const verdict = await held(strict);

    expect(verdict?.faults).toEqual([]);
    expect(verdict?.seen).toMatchObject({ compared: 36 });
    expect(verdict?.seen.kept).toBeGreaterThan(10);
    expect(verdict?.seen.refused).toBeGreaterThan(0);
  }, 120_000);

  it.each([
    [
      "a record read past its handler, as whoever it is kept for",
      /threads: \(key, caller, arrived\) => handlers\.threads\.read\(caller, key, arrived\),/,
      'threads: async (key) => { const found = await repositories.threads.read("eve", key); return found === undefined ? { status: 404 } : { status: 200, body: found }; },',
      "the routes give",
    ],
    [
      "a list asked with a role nobody gave",
      "handlers.messages.list(caller,",
      'handlers.messages.list(caller.kind === "identified" ? { ...caller, roles: ["reader"] } : caller,',
      "the routes refuse",
    ],
    [
      "a refusal answered as a record that is not there",
      "answer.status === 200 ? answer.body : answer.status === 404 ? null : problemOf(answer)",
      "answer.status === 200 ? answer.body : null",
      "the routes refuse",
    ],
    [
      "a record that is not there answered as a refusal",
      "answer.status === 404 ? null : problemOf(answer)",
      "problemOf(answer)",
      "the routes refuse",
    ],
    [
      "what to come back with left out",
      "...(challenge === undefined ? {} : { challenge }),",
      "",
      "come back with",
    ],
    [
      "handlers that are not handed the record",
      "createThreadHandlers(repositories.threads, audit)",
      "createThreadHandlers(repositories.threads)",
      "put on record",
    ],
    [
      "a record read once for each field that points at it",
      /const answer = held\.get\(name\) \?\? (reads\[of\]\([^;]*\));/,
      "const answer = $1;",
      "put on record",
    ],
    [
      "a depth that is not held",
      ": at.level > MAX_DEPTH\n",
      ": at.level > 100\n",
      "13 fields deep",
    ],
    [
      "fragments inside one another that are followed however deep",
      "return at.inline >= MAX_DEPTH\n",
      "return at.inline >= 100000\n",
      "13 fragments written inside one another",
    ],
    [
      "a page whose records cost nothing",
      "cost: own.cost + each * many,",
      "cost: own.cost,",
      "10 pages of 200",
    ],
    [
      "lists that are not counted",
      ": sum.lists > MAX_LISTS\n",
      ": sum.lists > 100000\n",
      "11 lists",
    ],
    [
      "reads that are not counted",
      ": sum.calls > MAX_CALLS\n",
      ": sum.calls > 100000\n",
      "202 records by key",
    ],
    [
      "writes that are not counted",
      ": sum.writes > MAX_WRITES\n",
      ": sum.writes > 100000\n",
      "11 writes",
    ],
    [
      "a version that is not the routes'",
      "0xcbf29ce484222325n",
      "0xcbf29ce484222326n",
      "the routes give",
    ],
    [
      "a schema that describes itself",
      'inward: own.inward || name === "__schema" || name === "__type"',
      "inward: false",
      "a query about the schema",
    ],
    [
      "a check of the document that is left to throw",
      /const checked = tried\(\(\) =>\s*validate\(schema, document, RULES, \{ maxErrors: 1 \}\),?\s*\);/,
      'const checked = { kind: "read" as const, value: validate(schema, document, RULES, { maxErrors: 1 }) };',
      "two lists of one name",
    ],
  ])(
    "finds %s",
    async (_what, from, to, words) => {
      const faults = await faultsWith(from, to);

      expect(faults.filter((fault) => fault.includes(words))).not.toEqual([]);
    },
    120_000,
  );
});
