import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FieldNode, FieldShape } from "@formationjs/core";
import { camelCase } from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { ProjectConfig } from "@formationjs/project";
import type { ApiFrameworkId } from "@formationjs/registry";
import type { Operation, Resource } from "@formationjs/resource";
import {
  GRAPH_NAMES,
  containsFields,
  cursorOrders,
  fieldName,
  filterFields,
  rangeFields,
  resourceFromForm,
  sortFields,
  supports,
  targetFromForm,
} from "@formationjs/resource";
import type { GraphSchema } from "@formationjs/server-kit";
import { graphSchemaOf, graphSchemaText } from "@formationjs/server-kit";
import * as graphqlPlugin from "prettier/plugins/graphql";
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
 * handler that reads, and for a list the ways of narrowing and ordering it
 * that the routes have. A schema that offered more would be a promise
 * nothing keeps, and one that silently offered less would be a field
 * somebody finds missing in production.
 *
 * The tests beside the emitter hold that for the schemas somebody thought
 * of. This holds it for all of them, whatever the fields are called and
 * whichever operations a resource has, and holds first that the text is
 * GraphQL at all. Nothing serves the schema yet, so nothing here is run:
 * what is read is the document, by a parser that is not the emitter's own
 * (Prettier's, which is the reference parser of the language and is in this
 * repository already as the formatter).
 *
 * That parser reads grammar and nothing more. What a schema must also be to
 * be one (each name once, each type named a type there is, an input made
 * only of what can be sent) is checked here by hand, from what it read.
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
 * What is wrong with a document as a GraphQL schema that only reads: its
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
      .map((one) => `holds a ${one.kind}, which a schema of reads has no use for`),
    ...repeated(names).map((name) => `defines "${name}" twice`),
    ...names
      .filter((name) => BUILT_IN.includes(name))
      .map((name) => `defines "${name}", which every schema has already`),
    ...names
      .filter((name) => name === "Mutation" || name === "Subscription")
      .map((name) => `defines "${name}": this schema only reads`),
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
    const follows = type.members.filter((member) => !own.includes(member.name));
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

  it("narrows and orders a list by what the routes do, and by nothing else", async () => {
    await holds(anyProject, (project) => {
      const made = written(resourcesOf(project));

      expect(made === undefined ? [] : argumentFaults(made, made.text)).toEqual([]);
    });
  });

  it("says each thing it leaves out once, to the run, as a warning under its own code", async () => {
    // Exhaustive on purpose: a new kind of omission has to say here what it is said as.
    const codes: Readonly<Record<GraphSchema["omissions"][number]["kind"], string>> = {
      field: "graphql/field-left-out",
      "enum-as-text": "graphql/enum-as-text",
      argument: "graphql/argument-left-out",
      reference: "graphql/reference-unnamed",
      resource: "graphql/resource-left-out",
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
      (["field", "enum-as-text", "argument", "reference"] as const).filter(
        (kind) => omitted(kind) === 0,
      ),
    ).toEqual([]);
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
        documentFaults(changed("  subject: String!\n", "  subject: String!\n  subject: Int\n")),
        "two fields",
      ),
    ).toHaveLength(1);
  });

  it("finds what a parser of grammar does not: an input in an answer, a write, a kept name", () => {
    expect(
      about(
        documentFaults(changed("  subject: String!\n", "  subject: ThreadFilter\n")),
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
      about(documentFaults(`${made.text}\ntype Mutation {\n  a: Int\n}\n`), "only reads"),
    ).toHaveLength(1);
    expect(
      about(
        documentFaults(changed("  subject: String!\n", "  __subject: String!\n")),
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
    expect(fieldFaults(made, changed("  subject: String!\n", ""))).toEqual([
      '"subject" of Thread is not in the schema, and nothing says so',
    ]);
    expect(fieldFaults(made, changed("  street: String\n", "  road: String\n"))).toEqual([
      '"shipTo.street" of Thread is not in the schema, and nothing says so',
    ]);
    // A field the record does not have, under a name made to fit.
    expect(
      about(
        fieldFaults(
          made,
          changed("  subject: String!\n", "  subject: String!\n  bed_number: Int\n"),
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
          "  descending: Boolean = false\n}\n\ntype Message",
          "  descending: Boolean = true\n}\n\ntype Message",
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

// ---- The key that is named and not yet served ----------------------------------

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

  it("refuses the words that would serve a schema, which nothing does yet, and any other", async () => {
    await holds(
      anyProject,
      async (project) => {
        expect(await generated(project, "graph")).toEqual({
          kind: "failed",
          diagnostics: [
            expect.objectContaining({
              severity: "error",
              message: 'graphql "graph" is on the roadmap but not implemented yet.',
              path: ["server"],
            }),
          ],
        });
        expect(await generated(project, "subgraph")).toMatchObject({
          kind: "failed",
          diagnostics: [
            { message: 'graphql "subgraph" is on the roadmap but not implemented yet.' },
          ],
        });
        expect(await generated(project, "/graphql")).toMatchObject({
          kind: "failed",
          diagnostics: [{ message: 'Unknown graphql "/graphql". Known: none, graph, subgraph.' }],
        });
      },
      PROJECTS,
    );
  }, 240_000);
});
