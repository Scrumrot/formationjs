import type { Diagnostic, FieldNode, FieldShape, Outcome } from "@formationjs/core";
import {
  INDEX_SEGMENT,
  article,
  camelCase,
  failed,
  jsonText,
  legible,
  ok,
  pascalCase,
  singularize,
  splitWords,
} from "@formationjs/core";
import type { KeyType, Resource } from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  GRAPH_NAMES,
  containsFields,
  cursorOrders,
  fieldName,
  filterFields,
  holdsNull,
  inputFields,
  isInstant,
  rangeFields,
  requiredInRecord,
  sortFields,
  supports,
} from "@formationjs/resource";

import { DEFAULT_LIMIT, MAX_LIMIT, readsBody } from "./emit-handlers.js";
import { offsetOnlyNotes } from "./emit-openapi.js";
import { nounOf } from "./names.js";

/**
 * A project's resources as one GraphQL schema: first as data, then as the
 * text of a schema document (SDL).
 *
 * Two pure functions and nothing that runs. No file is written from here yet
 * and no library is imported: the schema is text, which is what lets it be
 * read, held to its rules and argued with before anything serves it. What
 * will serve it calls the generated handlers, the ones the routes call, so
 * that who may ask (`access`), which records they are given (`records`) and
 * what is put on record are decided in one place for both surfaces. So this
 * schema says what the handlers can be asked, and nothing they cannot.
 *
 * A field of `Query` for one record and for a list, and a field of `Mutation`
 * for each write a resource's handlers take: a create, a replace, a revise
 * and a delete. A write's input is typed by what the write accepts, and its
 * values are the handler's to judge, as a JSON body's are. A file of records
 * (the CSV import) has no field: its body is a file, and GraphQL has no type
 * for one.
 *
 * The rule for what the schema cannot say is that it is left out and said,
 * never approximated. A field GraphQL has no type for (a value that may be
 * one of several shapes, a file) is not in the type, and the run names it. A
 * field added to a schema later breaks no client. A field whose type was a
 * guess would break them the day the guess was put right.
 *
 * A project may ask for the schema as a federated subgraph's: what a gateway
 * joins to the schemas of other services (Apollo Federation 2). It is the same
 * schema, with three things said besides, and each is decided here for every
 * language that serves one.
 *
 * Which types are entities. An entity is a type a gateway may ask a record of
 * by its key alone, from another service's answer that holds the key. A
 * resource's type is one where the resource has a `read`, since its `read` is
 * what answers, and where the schema can say its key. One that is listed and
 * never read is no entity: nothing could answer for it.
 *
 * What is composed. `graphSchemaText` is the text a gateway is given
 * (`_service { sdl }`): the schema, which version of the specification it is
 * written to (`@link`), and each entity's key (`@key`). It holds none of the
 * specification's own definitions, which composition adds for itself. The
 * specification lets a Federation 2 subgraph send them too, and asks a
 * Federation 1 one not to, so without them one text does for both.
 *
 * What is executed. A library that builds a schema from text has to be given
 * those definitions, so they are a second text (`graphFederationText`), read
 * after the first. Two texts and not one with parts cut out of it: nothing has
 * to find, in a document, which lines are for whom.
 *
 * Left for later, with room kept for it: a field that points at an entity
 * another service owns. That is a type of this schema that holds its key and
 * nothing else (`@key(fields: "id", resolvable: false)`). It would be a
 * definition like the others and never one of `entities`, which are the types
 * this service answers for.
 */

// ---- The schema as data ---------------------------------------------------------

/** A type as a field names one: `Thread`, `String!`, `[String!]!`. */
export type GraphType =
  | Readonly<{ kind: "named"; name: string; required: boolean }>
  | Readonly<{ kind: "list"; of: GraphType; required: boolean }>;

export type GraphArgument = Readonly<{ name: string; type: GraphType; description?: string }>;

export type GraphField = Readonly<{
  name: string;
  type: GraphType;
  description?: string;
  arguments: readonly GraphArgument[];
}>;

export type GraphInputField = Readonly<{
  name: string;
  type: GraphType;
  description?: string;
  /** A default as the document writes one. Only where leaving the field out and sending this are one request. */
  fallback?: string;
}>;

export type GraphDefinition =
  | Readonly<{ kind: "scalar"; name: string; description: string }>
  | Readonly<{ kind: "enum"; name: string; description?: string; values: readonly string[] }>
  | Readonly<{ kind: "type"; name: string; description?: string; fields: readonly GraphField[] }>
  | Readonly<{
      kind: "input";
      name: string;
      description?: string;
      fields: readonly GraphInputField[];
    }>;

/** The handlers a field of `Query` can stand for. */
export type GraphOperation = "read" | "list";

/**
 * The handlers a field of `Mutation` can stand for, by the names the handlers
 * and an entry on record have for them. `update` replaces a whole record, and
 * `revise` the fields it is sent.
 */
export type GraphWrite = "create" | "update" | "revise" | "remove";

/** A field of `Query`, with the handler it asks: one for each, and none for an operation a resource lacks. */
export type GraphRootField = GraphField & Readonly<{ resource: string; operation: GraphOperation }>;

/** A field of `Mutation`, with the handler it asks: one for each write, and none for one a resource lacks. */
export type GraphMutationField = GraphField & Readonly<{ resource: string; operation: GraphWrite }>;

/** Why a field is not in its type. */
export type FieldLeftOutWhy =
  /** Its own name is one GraphQL cannot say. */
  | "name"
  /** A value that may be one of several shapes. */
  | "union"
  | "file"
  /** What the schema's reader could make nothing of. */
  | "unsupported"
  /** A choice among text and numbers together: a field has one type. */
  | "mixed-enum"
  /** A nested value whose type has no name: its path has no letter or digit a name takes. */
  | "type-unnamed"
  /** A nested value whose type would have a name the schema keeps: a resource's own, or one of GraphQL's. */
  | "type-name-taken"
  /** A nested value whose type would have a name others would have too, so that none of them has it. */
  | "type-name-shared"
  /** A nested value none of whose fields could be said. */
  | "nothing-inside";

/** Why a choice among options is its plain type and no `enum`. */
export type EnumAsTextWhy =
  /** An option is not a GraphQL name: `in-progress`, `true`, the same one twice. */
  | "option-names"
  /** The options are numbers. */
  | "numbers"
  | "type-unnamed"
  | "type-name-taken"
  | "type-name-shared";

/** Why a nested value that is read here cannot be sent here. */
export type InputLeftOutWhy =
  /** Its input would have a name the schema keeps, or one a type that is read already has. */
  | "type-name-taken"
  /** Something in it has to be sent and cannot be said, so no value of it could be accepted. */
  | "requires"
  /** Nothing inside it can be sent. */
  | "nothing-inside";

/** Why a write a resource's handlers take has no field of `Mutation`. */
export type MutationLeftOutWhy =
  /** Its input would have a name something else in the schema has. */
  | "type-name-taken"
  /** A field it has to be sent is one its input cannot hold, so it could never succeed. */
  | "requires"
  /** No field of the resource can be sent, and an input has to have a field. */
  | "nothing-to-send";

/**
 * Something that would declare a type by a name: the type of a nested value,
 * the enum of a choice, or the input one field of a list is narrowed by. Told
 * to another that would have had the same name, so that a person knows which
 * two fields met and can rename either.
 */
export type GraphWant = Readonly<{
  resource: string;
  /** The field it is the value of, or the field a list is narrowed by. */
  path: readonly string[];
  as: "type" | "enum" | "filter";
}>;

/**
 * One thing the schema does not say that the routes do, or says more loosely.
 * A value for each, so that a reader of the schema can be handed what a
 * person is told, and a law can hold that nothing was dropped in silence.
 */
export type GraphOmission =
  | Readonly<{
      kind: "field";
      resource: string;
      path: readonly string[];
      why: FieldLeftOutWhy;
      /** The name its type would have had, where it got as far as a name. */
      typeName?: string;
      /** What else would have had that name, where the name is nothing's for that. */
      sharedWith?: readonly GraphWant[];
    }>
  | Readonly<{
      kind: "enum-as-text";
      resource: string;
      path: readonly string[];
      why: EnumAsTextWhy;
      /** The type it is held as. */
      heldAs: string;
      typeName?: string;
      sharedWith?: readonly GraphWant[];
    }>
  | Readonly<{
      kind: "argument";
      resource: string;
      /** The field a list is narrowed or sorted by on the routes, and not here. */
      field: string;
      argument: "filter" | "sort";
      why: "type-name-taken" | "type-name-shared" | "kept-word";
      typeName?: string;
      sharedWith?: readonly GraphWant[];
    }>
  | Readonly<{
      kind: "reference";
      resource: string;
      /** The field that holds the other record's key, which is in the type. */
      field: string;
      to: string;
      /** The names the field for the record itself could have had, each taken. */
      tried: readonly string[];
    }>
  | Readonly<{ kind: "resource"; resource: string; why: "name" | "no-fields" }>
  | Readonly<{
      /** A nested value that is in its type and in no input. One that is not in its type is a `field`. */
      kind: "input";
      resource: string;
      path: readonly string[];
      why: InputLeftOutWhy;
      typeName?: string;
      /** The fields inside it that have to be sent and cannot be said, where that is why. */
      needs?: readonly (readonly string[])[];
    }>
  | Readonly<{
      kind: "mutation";
      resource: string;
      operation: GraphWrite;
      why: MutationLeftOutWhy;
      typeName?: string;
      /** The fields it has to be sent and cannot be, where that is why. */
      needs?: readonly (readonly string[])[];
    }>
  | Readonly<{
      kind: "version";
      resource: string;
      /** The name the field for a record's version would have had, which the record's own fields have. */
      field: string;
    }>
  | Readonly<{
      kind: "entity";
      resource: string;
      /** The field that holds its key, which the schema cannot say. */
      field: string;
    }>;

/**
 * A field that answers the record another field points at: which type it is
 * in, what it is called there, the field beside it that holds the key, and the
 * resource whose `read` it asks. Said as data, beside the type it is a field
 * of, so that whatever serves the schema is told which fields ask a handler
 * and does not work it out from where a field stands in its type.
 */
export type GraphFollow = Readonly<{
  /** The type the field is in: a resource's own. */
  type: string;
  /** The field: `thread`. */
  name: string;
  /** The field of the same type that holds the key: `threadId`. */
  by: string;
  /** The resource pointed at, by name. Its type has that name too. */
  resource: string;
}>;

/**
 * A field that answers a record's version: which type it is in, and what it
 * is called there. Said as data for the reason a `GraphFollow` is: it is no
 * field of the record, and whatever serves the schema makes it.
 */
export type GraphVersion = Readonly<{ type: string; name: string }>;

/**
 * A type a gateway may ask a record of by its key. Said as data, like a
 * `GraphFollow`: whatever serves the schema is told which types those are, and
 * which field of each a representation holds the key in.
 */
export type GraphEntity = Readonly<{
  /** The resource whose `read` answers, by name. Its type has that name too. */
  resource: string;
  /** The field the key is in, by its name in the type: `id`. One field: a resource has no other kind of key. */
  key: string;
}>;

/** What a schema says besides where it is a subgraph's. No entity at all is a subgraph still: a gateway joins its `Query`. */
export type GraphSubgraph = Readonly<{ entities: readonly GraphEntity[] }>;

export type GraphSchema = Readonly<{
  /** Every definition but `Query` and `Mutation`, in the order the document has them. */
  definitions: readonly GraphDefinition[];
  /** The fields of `Query`: at least one. */
  query: readonly GraphRootField[];
  /** The fields of `Mutation`. None, and the document has no such type, where nothing in it can be written. */
  mutation: readonly GraphMutationField[];
  /** Every field that answers a record's version, in the order the document has them. */
  versions: readonly GraphVersion[];
  /** Every field that answers the record another points at, in the order the document has them. */
  follows: readonly GraphFollow[];
  /** Where the schema is a subgraph's. Left out of any other, whose text is then what it was before there were subgraphs. */
  subgraph?: GraphSubgraph;
  omissions: readonly GraphOmission[];
}>;

/** What a schema is asked for as, besides what its resources say. */
export type GraphSchemaOptions = Readonly<{
  /** Whether a gateway is to join it to others. */
  subgraph?: boolean;
}>;

// ---- Names ----------------------------------------------------------------------

const GRAPH_NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;

/**
 * Whether GraphQL can say a name: letters, digits and underscores, not a
 * digit first, and not two underscores first, which the language keeps for
 * what a schema says about itself.
 *
 * A name is never made to fit. `bed-number` written as `bed_number` would be
 * a second spelling of one field, which a filter, a sort, an issue's path and
 * every client would each have to translate, and two fields could come to
 * the same one.
 */
export const isGraphName = (name: string): boolean =>
  GRAPH_NAME.test(name) && !name.startsWith("__");

/** The three names an `enum` may not have a value called: each is a value already. */
const KEPT_WORDS: readonly string[] = ["true", "false", "null"];

const isEnumValue = (name: string): boolean => isGraphName(name) && !KEPT_WORDS.includes(name);

/**
 * The names every resource takes in the schema, whether or not it uses each
 * today: which of them are declared changes with its operations and its
 * fields, and a clash should not wait for a field to arrive.
 */
const resourceNames = (
  resource: Pick<Resource, "name">,
): Readonly<{ record: string; page: string; filter: string; sort: string; sortField: string }> => ({
  record: resource.name,
  page: `${resource.name}Page`,
  filter: `${resource.name}Filter`,
  sort: `${resource.name}Sort`,
  sortField: `${resource.name}SortField`,
});

/**
 * The names of the two inputs a resource is written by: a whole record, which
 * a create and a replace take, and the changes to one, which a revise takes.
 *
 * Apart from `resourceNames`, and not held as those are. A name in there is
 * one no nested value may have for its type, and two resources that meet in
 * one stop the run. These came later, to projects that were already served a
 * schema: held as strictly, they would have taken a type a client was reading
 * (an order with a field called `input` has an `OrderInput`), or stopped the
 * run of a project with an `Order` and an `OrderInput` that had asked for
 * nothing new. So where one of these meets a name that is read, what is read
 * keeps it, and the writes that would have taken the input are left out and
 * said.
 */
const writeNames = (
  resource: Pick<Resource, "name">,
): Readonly<{ input: string; changes: string }> => ({
  input: `${resource.name}Input`,
  changes: `${resource.name}Changes`,
});

/** The input a nested value is sent as: its type's name with `Input` after it. */
const inputNameOf = (typeName: string): string => `${typeName}Input`;

/**
 * The fields of `Mutation` a resource is written by, in the words its
 * description has for the same four (`operationId` in `emit-openapi.ts`). A
 * replace is not called an update: in most graphs an update keeps what it is
 * not sent, and this one does not.
 *
 * No two resources come to one of these: a resource's name is in it as it is
 * written, and no two resources have one name.
 */
const mutationNames = (resource: Pick<Resource, "name">): Readonly<Record<GraphWrite, string>> => ({
  create: `create${resource.name}`,
  update: `replace${resource.name}`,
  revise: `revise${resource.name}`,
  remove: `delete${resource.name}`,
});

/** What a record's version is called: the word the routes send it under. */
const VERSION_FIELD = "etag";

/**
 * The fields of `Query` a resource is asked by: one record by its name, the
 * list by its plural. Each is a field only where the resource has that
 * handler, and is held as a name only then (`namesTaken`).
 */
const rootNames = (
  resource: Pick<Resource, "name" | "plural">,
): Readonly<Record<GraphOperation, string>> => ({
  read: camelCase(resource.name),
  list: camelCase(resource.plural),
});

/** Where in a record a nested value is: a field's path, with `*` for a list's items. */
type Place = readonly string[];

/**
 * A place as the words of a name: each segment of its path, and a list's
 * items in the singular (`lines.*` is a `Line`). The rule the Rust emitter
 * names a nested struct by (`wordsAt` in api-axum's `names.ts`), so that one
 * nested value has one name in every language it is typed in.
 */
const wordsAt = (place: Place): readonly string[] =>
  place.flatMap((segment, at) =>
    segment === INDEX_SEGMENT
      ? []
      : [place[at + 1] === INDEX_SEGMENT ? singularize(splitWords(segment).join(" ")) : segment],
  );

/** `Order` and `lines.*` give `OrderLine`. Nothing where a segment has no letter or digit a name takes. */
const typeNameAt = (resource: Pick<Resource, "name">, place: Place): string | undefined => {
  const parts = wordsAt(place).map(pascalCase);

  return parts.some((part) => part === "") ? undefined : `${resource.name}${parts.join("")}`;
};

/** The input one field of a list is narrowed by: `Message` and `threadId` give `MessageThreadIdFilter`. */
const filterNameOf = (resource: Pick<Resource, "name">, field: string): string =>
  `${resource.name}${pascalCase(field)}Filter`;

// ---- What a shape is in the schema ------------------------------------------------

type NumberShape = Extract<FieldShape, { kind: "number" }>;
type EnumShape = Extract<FieldShape, { kind: "enum" }>;

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;

/** What is said of a whole number held as `Float`, which is the one thing its type does not say. */
const WHOLE_NOTE = "A whole number.";

/**
 * `Int` only where the schema's own bounds prove every value fits in 32 bits,
 * which is all a GraphQL `Int` holds. The rule a table's column is typed by
 * (`integerType` in db-postgres), so a field is `Int` here exactly where it
 * is `integer` there. Anything wider is `Float`, which holds every whole
 * number the routes send, and is described as one.
 */
const fitsInt = (shape: NumberShape): boolean =>
  shape.min !== undefined &&
  shape.max !== undefined &&
  shape.min.value >= INT_MIN &&
  shape.max.value <= INT_MAX;

const numberType = (shape: NumberShape): Readonly<{ name: string; note?: string }> =>
  !shape.integer
    ? { name: "Float" }
    : fitsInt(shape)
      ? { name: "Int" }
      : { name: "Float", note: WHOLE_NOTE };

type EnumReading =
  /** Every option is text and a name an `enum` can have a value called, each once. */
  | Readonly<{ kind: "named"; values: readonly string[] }>
  | Readonly<{ kind: "plain"; heldAs: string; why: "option-names" | "numbers" }>
  | Readonly<{ kind: "mixed" }>;

const enumReading = (shape: EnumShape): EnumReading => {
  const values = shape.options.map((option) => option.value);
  const texts = values.filter((value): value is string => typeof value === "string");
  const numbers = values.filter((value): value is number => typeof value === "number");

  if (texts.length === values.length) {
    return values.length > 0 && texts.every(isEnumValue) && new Set(texts).size === texts.length
      ? { kind: "named", values: texts }
      : { kind: "plain", heldAs: "String", why: "option-names" };
  }

  if (numbers.length === values.length) {
    return {
      kind: "plain",
      heldAs: numbers.every(
        (value) => Number.isInteger(value) && value >= INT_MIN && value <= INT_MAX,
      )
        ? "Int"
        : "Float",
      why: "numbers",
    };
  }

  return { kind: "mixed" };
};

/** The options of a choice held as its plain type, where its type no longer lists them. */
const optionsNote = (shape: EnumShape): string =>
  `One of ${shape.options.map((option) => JSON.stringify(option.value)).join(", ")}.`;

/**
 * Every name a nested value or a choice would declare a type by, at any
 * depth: asked before anything is built, of every resource, so that a name
 * two of them would have is known to be taken whichever is built first.
 *
 * Only below a field whose own name can be said. A field that cannot is left
 * out whole, and what is inside it takes no name.
 *
 * Each with the field that would have it (`path`, the path of the field the
 * value at this place is the value of), so that where two meet each can be
 * told of the other.
 */
// No `default` arm: a new shape has to say here what it declares, or fail to compile.
const namesDeclared = (
  resource: Resource,
  shape: FieldShape,
  place: Place,
  path: readonly string[],
): readonly Wanted[] => {
  const named = (as: "type" | "enum"): readonly Wanted[] => {
    const name = typeNameAt(resource, place);

    return name === undefined ? [] : [{ name, resource: resource.name, path, as }];
  };

  switch (shape.kind) {
    case "object":
      return [
        ...named("type"),
        ...shape.fields
          .filter((field) => isGraphName(fieldName(field)))
          .flatMap((field) =>
            namesDeclared(resource, field.shape, [...place, fieldName(field)], field.path),
          ),
      ];
    case "array":
      return namesDeclared(resource, shape.of, [...place, INDEX_SEGMENT], path);
    case "enum":
      return enumReading(shape).kind === "named" ? named("enum") : [];
    case "string":
    case "number":
    case "boolean":
    case "date":
    case "file":
    case "union":
    case "unsupported":
      return [];
  }
};

/** One field of a list's `filter`, with what the routes read for it. */
type Narrowed = Readonly<{ name: string; is: boolean; range: boolean; contains: boolean }>;

/**
 * The fields a list is narrowed by on the routes, in schema order, each with
 * the ways it is: to one value (`filterFields`), to a range (`rangeFields`),
 * to text it contains (`containsFields`). Read off the three lists every
 * other reader goes by, so the schema offers no filter the handlers refuse.
 */
const narrowedBy = (resource: Resource): readonly Narrowed[] => {
  const [exact, ranges, containing] = [
    filterFields(resource).map(({ name }) => name),
    rangeFields(resource).map(({ name }) => name),
    containsFields(resource).map(({ name }) => name),
  ];

  return resource.fields.map(fieldName).flatMap((name) => {
    const narrowed = {
      name,
      is: exact.includes(name),
      range: ranges.includes(name),
      contains: containing.includes(name),
    };

    return narrowed.is || narrowed.range || narrowed.contains ? [narrowed] : [];
  });
};

/** A name something would declare a type by, with what would. */
type Wanted = GraphWant & Readonly<{ name: string }>;

/**
 * How a name a nested value, a choice or a field's filter would have stands.
 * Told apart because a person is told different things: a name that is kept
 * is a resource's own, and a name two would have had is nowhere in the
 * schema, so what helps is which other field wanted it.
 */
type Standing =
  /** Its alone. */
  | Readonly<{ kind: "free" }>
  /** A resource's own, whether or not the resource declares it today, or one GraphQL keeps. */
  | Readonly<{ kind: "taken" }>
  /** Others would have it too, and so none of them does. */
  | Readonly<{ kind: "shared"; by: readonly Wanted[] }>;

type Context = Readonly<{
  resource: Resource;
  standing: (name: string) => Standing;
}>;

/** The same, with whether a name is one something that is read has, or could have: see `writeNames`. */
type InputContext = Context & Readonly<{ isRead: (name: string) => boolean }>;

const samePath = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((segment, at) => segment === right[at]);

/** Everything that would have a name but the one asking, as an omission carries it. */
const othersOf = (by: readonly Wanted[], self: GraphWant): readonly GraphWant[] =>
  by
    .filter(
      (one) =>
        !(one.resource === self.resource && one.as === self.as && samePath(one.path, self.path)),
    )
    .map(({ resource, path, as }) => ({ resource, path, as }));

/** What a shape came to: a type, with what it declares and what was said on the way, or why it has none. */
type Typed =
  | Readonly<{
      kind: "typed";
      type: GraphType;
      definitions: readonly GraphDefinition[];
      omissions: readonly GraphOmission[];
      note?: string;
    }>
  | Readonly<{
      kind: "left-out";
      why: FieldLeftOutWhy;
      typeName?: string;
      sharedWith?: readonly GraphWant[];
    }>;

const named = (name: string, required = false): GraphType => ({ kind: "named", name, required });

const scalar = (name: string, note?: string): Typed => ({
  kind: "typed",
  type: named(name),
  definitions: [],
  omissions: [],
  ...(note === undefined ? {} : { note }),
});

const DAY = "Date";
const INSTANT = "DateTime";

/**
 * The two scalars a schema declares for itself, each only where a field is
 * one. Text, as the routes send it and as the handlers' validators judge it:
 * the schema does not read a date a second way.
 */
const SCALARS: readonly Extract<GraphDefinition, { kind: "scalar" }>[] = [
  {
    kind: "scalar",
    name: DAY,
    description: "A day by the calendar, as the text the routes send: 2026-12-24.",
  },
  {
    kind: "scalar",
    name: INSTANT,
    description: "A point in time, as the text the routes send: 2026-12-24T09:30:00.000Z.",
  },
];

/** A description and what the schema adds to it, as two paragraphs. Nothing where there is neither. */
const describedBy = (
  ...parts: readonly (string | undefined)[]
): Readonly<{ description?: string }> => {
  const said = parts.flatMap((part) => (part === undefined || part.trim() === "" ? [] : [part]));

  return said.length === 0 ? {} : { description: said.join("\n\n") };
};

/**
 * A choice among options: an `enum` where every option is a name one can
 * hold and the enum's own name is free, and otherwise the plain type its
 * values are, with the options in its description. Never an enum with the
 * options respelled (`in-progress` as `IN_PROGRESS`): that would be a second
 * vocabulary, which every filter, every answer and every issue's message
 * would have to translate, and the handlers know one.
 *
 * What that costs is said where it happens: an option added later that is no
 * name (`not-yet`) turns the field from an enum into `String`, which a client
 * has to follow.
 */
const choiceOf = (
  context: Context,
  shape: EnumShape,
  place: Place,
  path: readonly string[],
): Typed => {
  const { resource, standing } = context;
  const reading = enumReading(shape);
  const plain = (
    heldAs: string,
    why: EnumAsTextWhy,
    typeName?: string,
    sharedWith?: readonly GraphWant[],
  ): Typed => ({
    kind: "typed",
    type: named(heldAs),
    definitions: [],
    omissions: [
      {
        kind: "enum-as-text",
        resource: resource.name,
        path,
        why,
        heldAs,
        ...(typeName === undefined ? {} : { typeName }),
        ...(sharedWith === undefined ? {} : { sharedWith }),
      },
    ],
    note: optionsNote(shape),
  });

  // No `default` arm: a new reading of a choice has to say what it is here.
  switch (reading.kind) {
    case "mixed":
      return { kind: "left-out", why: "mixed-enum" };
    case "plain":
      return plain(reading.heldAs, reading.why);
    case "named": {
      const name = typeNameAt(resource, place);

      if (name === undefined) return plain("String", "type-unnamed");

      const stands = standing(name);

      // No `default` arm: a new way for a name to stand has to say what a choice is then.
      switch (stands.kind) {
        case "taken":
          return plain("String", "type-name-taken", name);
        case "shared":
          return plain(
            "String",
            "type-name-shared",
            name,
            othersOf(stands.by, { resource: resource.name, path, as: "enum" }),
          );
        case "free":
          return {
            kind: "typed",
            type: named(name),
            definitions: [{ kind: "enum", name, values: reading.values }],
            omissions: [],
          };
      }
    }
  }
};

/**
 * The type of a value at a place, with the path of the field it is the value
 * of, which is what a person is told by.
 */
// No `default` arm: a new shape has to say here what it is in a schema, or fail to compile.
const typeOf = (
  context: Context,
  shape: FieldShape,
  place: Place,
  path: readonly string[],
): Typed => {
  const { resource, standing } = context;

  switch (shape.kind) {
    case "string":
      return scalar("String");
    case "boolean":
      return scalar("Boolean");
    case "number": {
      const { name, note } = numberType(shape);

      return scalar(name, note);
    }
    case "date":
      return scalar(isInstant(shape) ? INSTANT : DAY);
    case "enum":
      return choiceOf(context, shape, place, path);
    case "array": {
      const item = typeOf(context, shape.of, [...place, INDEX_SEGMENT], path);

      // An item may be null only where its schema says so (`nullableItems`).
      // A validator generated from the IR refuses a null item whatever the
      // schema says. A project that keeps its own validator, a Zod schema
      // with `z.array(z.string().nullable())`, does not: its handlers store
      // such an item and answer it. Typed `[String!]`, that one null would
      // fail the field, and from there the record and the page it is in. So
      // the type follows the schema and not the stricter validator, and a
      // list is `[T!]` everywhere else, where a null check would be asked of
      // every client for nothing.
      return item.kind === "left-out"
        ? item
        : {
            ...item,
            type: {
              kind: "list",
              of: { ...item.type, required: shape.nullableItems !== true },
              required: false,
            },
          };
    }
    case "object": {
      const name = typeNameAt(resource, place);

      if (name === undefined) return { kind: "left-out", why: "type-unnamed" };

      const stands = standing(name);

      if (stands.kind === "taken") {
        return { kind: "left-out", why: "type-name-taken", typeName: name };
      }
      if (stands.kind === "shared") {
        return {
          kind: "left-out",
          why: "type-name-shared",
          typeName: name,
          sharedWith: othersOf(stands.by, { resource: resource.name, path, as: "type" }),
        };
      }

      const inside = shape.fields.map((field) => nestedField(context, field, place));
      const fields = inside.flatMap((one) => one.fields);

      // A type with no field is not GraphQL, so a value nothing of which can
      // be said is left out whole, and said once: of the value, not of each
      // field in it.
      return fields.length === 0
        ? { kind: "left-out", why: "nothing-inside" }
        : {
            kind: "typed",
            type: named(name),
            definitions: [
              { kind: "type", name, fields },
              ...inside.flatMap((one) => one.definitions),
            ],
            omissions: inside.flatMap((one) => one.omissions),
          };
    }
    case "union":
      return { kind: "left-out", why: "union" };
    case "file":
      return { kind: "left-out", why: "file" };
    case "unsupported":
      return { kind: "left-out", why: "unsupported" };
  }
};

/** What one field came to: itself where it is in its type, and what was declared and said for it. */
type Drafted = Readonly<{
  fields: readonly GraphField[];
  definitions: readonly GraphDefinition[];
  omissions: readonly GraphOmission[];
}>;

const leftOut = (
  resource: Resource,
  path: readonly string[],
  why: FieldLeftOutWhy,
  typeName?: string,
  sharedWith?: readonly GraphWant[],
): Drafted => ({
  fields: [],
  definitions: [],
  omissions: [
    {
      kind: "field",
      resource: resource.name,
      path,
      why,
      ...(typeName === undefined ? {} : { typeName }),
      ...(sharedWith === undefined ? {} : { sharedWith }),
    },
  ],
});

const drafted = (field: FieldNode, typed: Typed, required: boolean, resource: Resource): Drafted =>
  typed.kind === "left-out"
    ? leftOut(resource, field.path, typed.why, typed.typeName, typed.sharedWith)
    : {
        fields: [
          {
            name: fieldName(field),
            type: { ...typed.type, required },
            ...describedBy(field.description, typed.note),
            arguments: [],
          },
        ],
        definitions: typed.definitions,
        omissions: typed.omissions,
      };

/**
 * A field inside a nested value. Never required, whatever its schema says: a
 * nested value is stored whole, as a document a table does not check, so a
 * record made before a field was added does not have it, and a schema that
 * promised it would fail the whole answer for one old record.
 */
const nestedField = (context: Context, field: FieldNode, within: Place): Drafted => {
  const name = fieldName(field);

  return !isGraphName(name)
    ? leftOut(context.resource, field.path, "name")
    : drafted(
        field,
        typeOf(context, field.shape, [...within, name], field.path),
        false,
        context.resource,
      );
};

/**
 * What a field that holds a key is typed as: the record's own key, or
 * another record's. Text and a uuid are `ID`. A whole number keeps its number
 * type, so that the value a client reads is the value the routes send: an
 * `ID` is answered as text, and `7` would have come back `"7"`.
 */
const keyTyped = (type: KeyType, shape: FieldShape | undefined): Typed => {
  // No `default` arm: a new kind of key has to say what it is typed as.
  switch (type) {
    case "uuid":
    case "string":
      return scalar("ID");
    case "integer": {
      const { name, note } =
        shape?.kind === "number" ? numberType(shape) : { name: "Float", note: WHOLE_NOTE };

      return scalar(name, note);
    }
  }
};

/**
 * One of a record's own fields. Required where every record has it and it is
 * never null there, which is what its column is held to.
 */
const ownField = (context: Context, field: FieldNode): Drafted => {
  const { resource } = context;
  const name = fieldName(field);

  if (!isGraphName(name)) return leftOut(resource, field.path, "name");

  const pointed = resource.references.find((reference) => reference.field === name);
  const typed =
    name === resource.key.name
      ? keyTyped(resource.key.type, field.shape)
      : pointed !== undefined
        ? keyTyped(pointed.to.key.type, field.shape)
        : typeOf(context, field.shape, [name], field.path);

  return drafted(field, typed, requiredInRecord(field) && !holdsNull(field), resource);
};

/** A key the server adds, which is no field of the schema's and is in every record. */
const addedKey = (resource: Resource): readonly GraphField[] => {
  const typed = keyTyped(resource.key.type, undefined);

  return resource.key.origin !== "added" || typed.kind === "left-out"
    ? []
    : [
        {
          name: resource.key.name,
          type: { ...typed.type, required: true },
          ...describedBy(typed.note),
          arguments: [],
        },
      ];
};

/** A resource's own fields, before any that follow a reference: what decides whether it has a type at all. */
type Own = Readonly<{
  resource: Resource;
  drafted: readonly Drafted[];
  key: readonly GraphField[];
}>;

const ownOf = (resource: Resource, standing: Context["standing"]): Own => ({
  resource,
  key: isGraphName(resource.key.name) ? addedKey(resource) : [],
  drafted: resource.fields.map((field) => ownField({ resource, standing }, field)),
});

const fieldsOf = (own: Own): readonly GraphField[] => [
  ...own.key,
  ...own.drafted.flatMap((one) => one.fields),
];

/**
 * Why a resource has no type, and so nothing in the schema: nothing where it
 * has one. Where it is that none of its fields can be said, each of them is
 * said after it with its own reason, since "not one of its fields" is no
 * answer to which field to rename.
 */
const unsaid = (own: Own): readonly GraphOmission[] =>
  !isGraphName(own.resource.name)
    ? [{ kind: "resource", resource: own.resource.name, why: "name" }]
    : fieldsOf(own).length === 0
      ? [
          { kind: "resource", resource: own.resource.name, why: "no-fields" },
          ...own.drafted.flatMap((one) => one.omissions),
        ]
      : [];

// ---- A field that follows a reference ---------------------------------------------

/**
 * The names the record a field points at may be asked for by, best first:
 * `threadId` and `thread_id` give `thread`, and anything gives itself with
 * `Record` after it.
 */
const followNames = (field: string): readonly string[] => {
  const short = /^(.+?)(?:Id|_id)$/.exec(field)?.[1];

  return [...(short !== undefined && isGraphName(short) ? [short] : []), `${field}Record`];
};

type Followed = Readonly<{
  /** The field for the record, by the name of the field that holds its key. */
  fields: ReadonlyMap<string, GraphField>;
  omissions: readonly GraphOmission[];
}>;

/**
 * A field for the record each reference points at, beside the field that
 * holds its key: the one thing the routes have no way to ask for.
 *
 * Only where the other resource can be read at all, since the field is that
 * resource's `read`, asked as whoever is calling. So it is null where there
 * is no such record and where there is one that is not the caller's, alike,
 * and never an error: the two are one answer on the routes too.
 *
 * A name is taken by any field the record has, in the type or not, and by a
 * reference named before it. Where both names are taken there is no field,
 * and the run says so.
 */
const followed = (own: Own, graphed: readonly Resource[]): Followed => {
  const { resource } = own;
  const kept = fieldsOf(own).map((field) => field.name);
  const held = [resource.key.name, ...resource.fields.map(fieldName)];

  return resource.references
    .filter((reference) => kept.includes(reference.field))
    .reduce<Followed & Readonly<{ taken: readonly string[] }>>(
      (so, reference) => {
        const to = graphed.find((other) => other.name === reference.to.name);

        if (to === undefined || !supports(to, "read")) return so;

        const tried = followNames(reference.field);
        const name = tried.find((candidate) => !so.taken.includes(candidate));

        return name === undefined
          ? {
              ...so,
              omissions: [
                ...so.omissions,
                {
                  kind: "reference",
                  resource: resource.name,
                  field: reference.field,
                  to: to.name,
                  tried,
                },
              ],
            }
          : {
              ...so,
              taken: [...so.taken, name],
              fields: new Map([
                ...so.fields,
                [
                  reference.field,
                  {
                    name,
                    type: named(to.name),
                    description: `The ${nounOf(to)} that ${JSON.stringify(reference.field)} points at. Null where it points at none, and where the one it points at is not the caller's to read.`,
                    arguments: [],
                  },
                ],
              ]),
            };
      },
      { fields: new Map(), omissions: [], taken: held },
    );
};

// ---- What a write takes -----------------------------------------------------------

/**
 * What a value is sent as: a type, with the inputs it declares, or that it
 * cannot be. `lost` is what cannot be said of it, by path: what a write that
 * replaces the value takes away.
 *
 * `omissions` holds only what is said nowhere else. A field that is not in
 * the type that is read is not in the input either, for the same reason, and
 * was said when it was left out of the type.
 */
type Sendable =
  | Readonly<{
      kind: "typed";
      type: GraphType;
      definitions: readonly GraphDefinition[];
      omissions: readonly GraphOmission[];
      lost: readonly (readonly string[])[];
      note?: string;
    }>
  | Readonly<{ kind: "left-out"; omissions: readonly GraphOmission[] }>;

/** One field of an input, or that it is in none, with whether a write has to be sent it. */
type SentField = Readonly<{ field: FieldNode; sent: Sendable }>;

/** Whether a write has to hold the field at all, be it as null. */
const hasToBeSent = (field: FieldNode): boolean => !field.optional;

/**
 * What is said of a field that has to be sent and may be null, which is the
 * one thing GraphQL has no way to say: a type there is either never null or
 * may be left out.
 */
const NULLABLE_NOTE = "Has to be sent, and may be null.";

/** Fields as an input's own, each required where `held` says it is as a write is checked. */
const inputFieldsOf = (fields: readonly SentField[], whole: boolean): readonly GraphInputField[] =>
  fields.flatMap(({ field, sent }) => {
    const asked = whole && hasToBeSent(field);

    return sent.kind === "left-out"
      ? []
      : [
          {
            name: fieldName(field),
            type: { ...sent.type, required: asked && !holdsNull(field) },
            ...describedBy(
              field.description,
              sent.note,
              asked && holdsNull(field) ? NULLABLE_NOTE : undefined,
            ),
          },
        ];
  });

/** The fields that have to be sent and that no input holds, by path. */
const neededBy = (fields: readonly SentField[]): readonly (readonly string[])[] =>
  fields.flatMap(({ field, sent }) =>
    sent.kind === "left-out" && hasToBeSent(field) ? [field.path] : [],
  );

/** What a write that replaces these fields takes away, since it cannot be said here. */
const lostIn = (fields: readonly SentField[]): readonly (readonly string[])[] =>
  fields.flatMap(({ field, sent }) => (sent.kind === "left-out" ? [field.path] : sent.lost));

/**
 * What a value at a place is sent as. A value that is not an object is sent
 * as the type it is read as. An object is an input of its own, since GraphQL
 * has no type that is both.
 */
// No `default` arm: a new shape has to say here how it is sent, or fail to compile.
const sendableOf = (
  context: InputContext,
  shape: FieldShape,
  place: Place,
  path: readonly string[],
): Sendable => {
  switch (shape.kind) {
    case "string":
    case "number":
    case "boolean":
    case "date":
    case "enum": {
      const typed = typeOf(context, shape, place, path);

      // Its enum is declared beside the type that is read, and what was said
      // of it was said there.
      return typed.kind === "left-out"
        ? { kind: "left-out", omissions: [] }
        : { ...typed, definitions: [], omissions: [], lost: [] };
    }
    case "array": {
      const item = sendableOf(context, shape.of, [...place, INDEX_SEGMENT], path);

      return item.kind === "left-out"
        ? item
        : {
            ...item,
            type: {
              kind: "list",
              of: { ...item.type, required: shape.nullableItems !== true },
              required: false,
            },
          };
    }
    case "object": {
      const { resource, isRead } = context;
      const read = typeOf(context, shape, place, path);
      const typeName = typeNameAt(resource, place);

      if (read.kind === "left-out" || typeName === undefined) {
        return { kind: "left-out", omissions: [] };
      }

      const name = inputNameOf(typeName);
      const leftOutFor = (
        omission: Readonly<{
          why: InputLeftOutWhy;
          typeName?: string;
          needs?: readonly (readonly string[])[];
        }>,
        within: readonly GraphOmission[] = [],
      ): Sendable => ({
        kind: "left-out",
        omissions: [{ kind: "input", resource: resource.name, path, ...omission }, ...within],
      });

      // No two nested values come to one input: they would have had one type,
      // and a type two would have is left to neither.
      if (isRead(name)) return leftOutFor({ why: "type-name-taken", typeName: name });

      const inside = shape.fields.map((field) => sentWithin(context, field, place));
      const omissions = inside.flatMap(({ sent }) => sent.omissions);
      const needs = neededBy(inside);
      const fields = inputFieldsOf(inside, true);

      // A value one of whose fields has to be there and cannot be said is one
      // no handler would take. Offered without that field it would be a write
      // that is refused each time it is sent.
      if (needs.length > 0) return leftOutFor({ why: "requires", needs }, omissions);
      if (fields.length === 0) return leftOutFor({ why: "nothing-inside" }, omissions);

      return {
        kind: "typed",
        type: named(name),
        definitions: [
          { kind: "input", name, fields },
          ...inside.flatMap(({ sent }) => (sent.kind === "typed" ? sent.definitions : [])),
        ],
        omissions,
        lost: lostIn(inside),
      };
    }
    case "union":
    case "file":
    case "unsupported":
      return { kind: "left-out", omissions: [] };
  }
};

/** A field inside a nested value, as it is sent. */
const sentWithin = (context: InputContext, field: FieldNode, within: Place): SentField => {
  const name = fieldName(field);

  return {
    field,
    sent: isGraphName(name)
      ? sendableOf(context, field.shape, [...within, name], field.path)
      : { kind: "left-out", omissions: [] },
  };
};

/** One of the record's own fields, as it is sent: a key as it is read, which is how it was handed out. */
const sentOwn = (context: InputContext, field: FieldNode): SentField => {
  const { resource } = context;
  const name = fieldName(field);
  const pointed = resource.references.find((reference) => reference.field === name);
  const key =
    name === resource.key.name
      ? resource.key.type
      : pointed === undefined
        ? undefined
        : pointed.to.key.type;

  if (!isGraphName(name) || key === undefined) return sentWithin(context, field, []);

  const typed = keyTyped(key, field.shape);

  return {
    field,
    sent:
      typed.kind === "left-out"
        ? { kind: "left-out", omissions: [] }
        : { ...typed, definitions: [], omissions: [], lost: [] },
  };
};

type Written = Readonly<{
  definitions: readonly GraphDefinition[];
  mutation: readonly GraphMutationField[];
  omissions: readonly GraphOmission[];
}>;

const WROTE_NOTHING: Written = { definitions: [], mutation: [], omissions: [] };

const mutationLeftOut = (
  resource: Resource,
  operation: GraphWrite,
  why: MutationLeftOutWhy,
  more: Readonly<{ typeName?: string; needs?: readonly (readonly string[])[] }> = {},
): Written => ({
  ...WROTE_NOTHING,
  omissions: [{ kind: "mutation", resource: resource.name, operation, why, ...more }],
});

/** Paths as a description lists them: `notes`, `lines.price`. */
const pathsSaid = (paths: readonly (readonly string[])[]): string =>
  sentence(paths.map((path) => `\`${legible(path.join("."))}\``));

const ID_ARGUMENT: GraphArgument = { name: "id", type: named("ID", true) };

/**
 * The argument a write is held to one version of a record by, handed to the
 * handler as the header of the same name would be.
 */
const ifMatchArgument = (versioned: boolean): GraphArgument => ({
  name: "ifMatch",
  type: named("String"),
  description: `Writes only over the version this names, which is what a record's ${versioned ? `\`${VERSION_FIELD}\`` : "`ETag` on the routes"} said when it was read. Where somebody has written to the record since, nothing is written and the error says \`changed\`. Left out or null, whatever is there is written over.`,
});

/** What a write answers where there is no such record, in the words a read has for it. */
const missingNote = (whose: "change" | "delete"): string =>
  `Null where there is no record of that key, and where there is one that is not the caller's to read. One that is theirs to read and not to ${whose} is an error.`;

/**
 * What a resource is written by: a field of `Mutation` for each write its
 * handlers take, and the inputs those take.
 *
 * An input is what the write accepts, read off the fields a body has
 * (`inputFields`): never a field the server owns. A field no input can hold
 * is left out. Where a create or a replace has to be sent that field, there
 * is no such mutation, since it could never succeed. A revise asks for no
 * field, so it is there for whatever can be said.
 *
 * What a replace takes away without being asked is said where it is
 * described. A whole record is what it is sent, so a field this schema cannot
 * say is blanked by every replace that is sent here.
 */
const writesOf = (own: Own, context: InputContext, versioned: boolean): Written => {
  const { resource } = own;
  const noun = nounOf(resource);
  const names = writeNames(resource);
  const called = mutationNames(resource);
  const sent = inputFields(resource).map((field) => sentOwn(context, field));
  const needs = neededBy(sent);
  const lost = lostIn(sent);
  const within = sent.flatMap((one) => (one.sent.kind === "typed" ? one.sent.definitions : []));
  const nested = sent.flatMap((one) => (one.sent.kind === "typed" ? one.sent.lost : []));
  const sendable = sent.some((one) => one.sent.kind === "typed");
  const revisable = supports(resource, "update");
  // Where a body holds the key too, the routes write the record the address
  // names, whatever the body says, and `id` is the address here.
  const addressed = inputFields(resource).some((field) => fieldName(field) === resource.key.name)
    ? `The record written is the one \`id\` names, whatever \`${resource.key.name}\` the input holds. `
    : "";
  const root = (
    operation: GraphWrite,
    description: string,
    args: readonly GraphArgument[],
  ): Written => ({
    ...WROTE_NOTHING,
    mutation: [
      {
        resource: resource.name,
        operation,
        name: called[operation],
        type: named(operation === "remove" ? "Boolean" : resource.name),
        description,
        arguments: args,
      },
    ],
  });
  /** A write that takes an input, where the input can be declared. */
  const taking = (operation: Exclude<GraphWrite, "remove">, typeName: string, made: Written) =>
    !sendable
      ? mutationLeftOut(resource, operation, "nothing-to-send")
      : operation !== "revise" && needs.length > 0
        ? mutationLeftOut(resource, operation, "requires", { needs })
        : context.isRead(typeName)
          ? mutationLeftOut(resource, operation, "type-name-taken", { typeName })
          : made;
  const whole = (typeName: string): GraphArgument => ({
    name: "input",
    type: named(typeName, true),
  });
  const create = supports(resource, "create")
    ? taking(
        "create",
        names.input,
        root("create", `Creates ${article(noun)} ${noun}, and answers it as it was stored.`, [
          whole(names.input),
        ]),
      )
    : WROTE_NOTHING;
  const update = revisable
    ? taking(
        "update",
        names.input,
        root(
          "update",
          `Replaces a whole ${noun}, and answers it as it was stored. A field left out is blanked, or holds its default, and is not kept${
            lost.length === 0
              ? ""
              : `, and so is what the record held in ${pathsSaid(lost)}, which this schema cannot say`
          }: \`${called.revise}\` keeps what it is not sent. ${addressed}${missingNote("change")}`,
          [ID_ARGUMENT, whole(names.input), ifMatchArgument(versioned)],
        ),
      )
    : WROTE_NOTHING;
  const revise = revisable
    ? taking(
        "revise",
        names.changes,
        root(
          "revise",
          `Replaces the fields it is sent and keeps the rest, and answers the ${noun} as it was stored. ${addressed}${missingNote("change")}`,
          [ID_ARGUMENT, whole(names.changes), ifMatchArgument(versioned)],
        ),
      )
    : WROTE_NOTHING;
  const remove = supports(resource, "delete")
    ? root(
        "remove",
        `Deletes ${article(noun)} ${noun}, and answers true where it did. ${missingNote("delete")}`,
        [ID_ARGUMENT, ifMatchArgument(versioned)],
      )
    : WROTE_NOTHING;
  const parts = [create, update, revise, remove];
  const mutation = parts.flatMap((one) => one.mutation);
  const takesWhole = create.mutation.length + update.mutation.length > 0;
  const takesChanges = revise.mutation.length > 0;

  return {
    mutation,
    definitions: [
      ...(takesWhole
        ? [
            {
              kind: "input" as const,
              name: names.input,
              description: `A whole ${noun}, as it is sent. What each field may hold is checked when it is written, as the routes check it.`,
              fields: inputFieldsOf(sent, true),
            },
          ]
        : []),
      ...(takesChanges
        ? [
            {
              kind: "input" as const,
              name: names.changes,
              description: `What to change of ${article(noun)} ${noun}. A field left out is kept, and one sent as null is blanked.${
                within.length === 0
                  ? ""
                  : ` A nested value is replaced whole${
                      nested.length === 0
                        ? ""
                        : `, and what it held in ${pathsSaid(nested)}, which this schema cannot say, is gone`
                    }.`
              }`,
              fields: inputFieldsOf(sent, false),
            },
          ]
        : []),
      ...(takesWhole || takesChanges ? within : []),
    ],
    // What was found of the fields is said only of a resource that is sent
    // them: one that is only read and deleted takes no input to leave one out of.
    omissions: [
      ...(readsBody(resource) ? sent.flatMap((one) => one.sent.omissions) : []),
      ...parts.flatMap((one) => one.omissions),
    ],
  };
};

/**
 * The field that answers a record's version, where something can be held to
 * one: `etag`, beside the record's own fields. The routes send a version as a
 * header, and a query has no header for each record it answers.
 *
 * Only in the type of a resource with a mutation that takes `ifMatch`, since
 * nothing else reads one. A record's own field of that name, or the field for
 * a record it points at, keeps it, and the run says so.
 */
const versionFieldOf = (resource: Resource): GraphField => ({
  name: VERSION_FIELD,
  type: named("String", true),
  description: `Which version of the ${nounOf(resource)} this is, as the routes send it in \`ETag\`. Sent back as \`ifMatch\`, it holds a write to the ${nounOf(resource)} as it was read here.`,
  arguments: [],
});

// ---- A list -----------------------------------------------------------------------

/** "PurchaseOrders" as the words of a sentence: "purchase orders". */
const pluralNoun = (resource: Pick<Resource, "plural">): string =>
  nounOf({ name: resource.plural });

type Listed = Readonly<{
  definitions: readonly GraphDefinition[];
  arguments: readonly GraphArgument[];
  omissions: readonly GraphOmission[];
}>;

/** One field of a list's filter: the input it is offered by, or why it is not. */
type FieldFilter =
  | Readonly<{ kind: "offered"; field: string; input: Extract<GraphDefinition, { kind: "input" }> }>
  | Readonly<{ kind: "left-out"; omission: GraphOmission }>;

/**
 * What a list is narrowed by, as one input for each field and one that holds
 * them. An input for each field and not one shared by all: which of `is`,
 * `from`, `to` and `contains` a field takes differs by field, and an input
 * that offered all four would offer what the handlers refuse.
 *
 * Each is typed as its field is in the record's type.
 */
const filterOf = (own: Own, standing: Context["standing"]): Listed => {
  const { resource } = own;
  const names = resourceNames(resource);
  const fields = fieldsOf(own);
  const each = narrowedBy(resource).flatMap((narrowed): readonly FieldFilter[] => {
    const field = fields.find((one) => one.name === narrowed.name);

    // Not in the type: its name is one GraphQL cannot say, which is said of
    // the field. Every other field a list is narrowed by is one value, and
    // one value always has a type.
    if (field === undefined || field.type.kind !== "named") return [];

    const input = filterNameOf(resource, narrowed.name);
    const stands = standing(input);

    if (stands.kind !== "free") {
      return [
        {
          kind: "left-out",
          omission: {
            kind: "argument",
            resource: resource.name,
            field: narrowed.name,
            argument: "filter",
            typeName: input,
            ...(stands.kind === "taken"
              ? { why: "type-name-taken" as const }
              : {
                  why: "type-name-shared" as const,
                  sharedWith: othersOf(stands.by, {
                    resource: resource.name,
                    path: [narrowed.name],
                    as: "filter",
                  }),
                }),
          },
        },
      ];
    }

    const value = named(field.type.name);

    return [
      {
        kind: "offered",
        field: narrowed.name,
        input: {
          kind: "input",
          name: input,
          fields: [
            ...(narrowed.is
              ? [{ name: "is", type: value, description: "Exactly this value." }]
              : []),
            ...(narrowed.range
              ? [
                  { name: "from", type: value, description: "This, or anything after it." },
                  { name: "to", type: value, description: "This, or anything before it." },
                ]
              : []),
            ...(narrowed.contains
              ? [
                  {
                    name: "contains",
                    type: named("String"),
                    description:
                      "Text that holds this, anywhere in it. The letters A to Z match in either case.",
                  },
                ]
              : []),
          ],
        },
      },
    ];
  });
  const offered = each.flatMap((one) => (one.kind === "offered" ? [one] : []));

  return {
    definitions:
      offered.length === 0
        ? []
        : [
            ...offered.map((one) => one.input),
            {
              kind: "input",
              name: names.filter,
              description: `What a list of ${pluralNoun(resource)} is narrowed to: the ones that hold all of what is given. A field given with nothing in it is refused, since it would narrow nothing.`,
              fields: offered.map((one) => ({ name: one.field, type: named(one.input.name) })),
            },
          ],
    arguments:
      offered.length === 0
        ? []
        : [
            {
              name: "filter",
              type: named(names.filter),
              description: `Which ${pluralNoun(resource)}. Left out, all the caller may list.`,
            },
          ],
    omissions: each.flatMap((one) => (one.kind === "left-out" ? [one.omission] : [])),
  };
};

/**
 * The fields a list can be sorted by here, of those the routes sort by
 * (`sortFields`): the ones that are in the record's type by a name an `enum`
 * can have a value called. And those that are in the type by a name it
 * cannot (`keptWords`), which the run is told of. One that is not in the
 * type was said when it was left out.
 */
const sortedBy = (
  own: Own,
): Readonly<{ values: readonly string[]; keptWords: readonly string[] }> => {
  const kept = fieldsOf(own).map((field) => field.name);
  const sorts = sortFields(own.resource).map(({ name }) => name);

  return {
    values: sorts.filter((name) => kept.includes(name) && isEnumValue(name)),
    keptWords: sorts.filter((name) => kept.includes(name) && !isEnumValue(name)),
  };
};

/**
 * What `next`, `after` and `sort` each say of the orders a list has no cursor
 * in, where it has one in others: under a sort by text with no maximum
 * length the routes answer no `next`, whether or not records follow, and
 * refuse `after`. A schema that promised `next` in every order would have a
 * client that pages until it is null stop after one page and take it for the
 * whole list.
 *
 * In the routes' own words (`offsetOnlyNotes`), since it is one list read
 * two ways. Only the sorts this schema offers are named: a field its
 * `SortField` leaves out cannot be sorted by here, so no client meets it.
 */
const cursorNotes = (own: Own): ReturnType<typeof offsetOnlyNotes> => {
  const { values } = sortedBy(own);

  return offsetOnlyNotes(own.resource, (name) => values.includes(name));
};

/**
 * What a list is put in order of: an `enum` of the fields the routes sort by
 * (`sortFields`), and an input that names one and a direction.
 *
 * `descending` states its default, the one place the schema does. Leaving it
 * out and sending `false` are one request, which is the whole test: a default
 * stated on a field of a record would be written into a record by a request
 * that never mentioned it.
 */
const sortOf = (own: Own): Listed => {
  const { resource } = own;
  const names = resourceNames(resource);
  const { values, keptWords } = sortedBy(own);

  return {
    definitions:
      values.length === 0
        ? []
        : [
            { kind: "enum", name: names.sortField, values },
            {
              kind: "input",
              name: names.sort,
              description: `What a list of ${pluralNoun(resource)} is put in order of. Those that are equal in it come in the order of their keys, and one that holds nothing in it comes last either way.`,
              fields: [
                { name: "by", type: named(names.sortField, true) },
                {
                  name: "descending",
                  type: named("Boolean"),
                  description: "The largest first. Left out, the smallest first.",
                  fallback: "false",
                },
              ],
            },
          ],
    arguments:
      values.length === 0
        ? []
        : [
            {
              name: "sort",
              type: named(names.sort),
              description: `What to put them in order of. Left out, the list is in its own order.${cursorNotes(own).sort}`,
            },
          ],
    omissions: keptWords.map((field) => ({
      kind: "argument",
      resource: resource.name,
      field,
      argument: "sort",
      why: "kept-word",
    })),
  };
};

/**
 * A page of a list, in the shape the routes answer: the records, how many
 * there are in all, and a cursor for the next page where the list has one.
 * Not GraphQL's usual edges and nodes: one list read two ways should be one
 * shape, and the cursor is the routes' own cursor.
 */
const pageOf = (own: Own, cursor: boolean): GraphDefinition => ({
  kind: "type",
  name: resourceNames(own.resource).page,
  description: `A page of ${pluralNoun(own.resource)}.`,
  fields: [
    {
      name: "items",
      type: { kind: "list", of: named(own.resource.name, true), required: true },
      arguments: [],
    },
    {
      name: "total",
      type: named("Int", true),
      description: "How many there are in all, so a caller can page.",
      arguments: [],
    },
    ...(cursor
      ? [
          {
            name: "next",
            type: named("String"),
            description: `A cursor for the page after this one, to be sent back as \`${AFTER_PARAMETER}\`. There exactly when at least one more follows this page in the order the list is in.${cursorNotes(own).next}`,
            arguments: [],
          },
        ]
      : []),
  ],
});

const listOf = (
  own: Own,
  standing: Context["standing"],
): Readonly<{
  definitions: readonly GraphDefinition[];
  root: GraphRootField;
  omissions: readonly GraphOmission[];
}> => {
  const { resource } = own;
  // As the routes say it: a list whose key is too long for a cursor has none,
  // answers no `next` and refuses `after`. One that has a cursor in some orders
  // and not in others says which, where each is described (`cursorNotes`).
  const cursor = cursorOrders(resource).kind !== "none";
  const [filter, sort] = [filterOf(own, standing), sortOf(own)];

  return {
    definitions: [pageOf(own, cursor), ...filter.definitions, ...sort.definitions],
    omissions: [...filter.omissions, ...sort.omissions],
    root: {
      resource: resource.name,
      operation: "list",
      name: rootNames(resource).list,
      type: named(resourceNames(resource).page),
      description: `A page of the ${pluralNoun(resource)} the caller may list.`,
      arguments: [
        ...filter.arguments,
        ...sort.arguments,
        {
          name: "limit",
          type: named("Int"),
          description: `How many to return: ${DEFAULT_LIMIT} where left out, and ${MAX_LIMIT} at most.`,
        },
        {
          name: "offset",
          type: named("Int"),
          description: cursor
            ? `How many to skip. Not with \`${AFTER_PARAMETER}\`, which is another way to say where a page starts.`
            : "How many to skip, which is the one way to say where a page starts: this list has no cursor.",
        },
        ...(cursor
          ? [
              {
                name: AFTER_PARAMETER,
                type: named("String"),
                description: `Where to read on from: the \`next\` a page of this list answered, handed back as it came.${cursorNotes(own).after}`,
              },
            ]
          : []),
      ],
    },
  };
};

/**
 * The field that answers one record. Its argument is `id` whatever the key
 * is called, and an `ID` whatever the key holds: a handler is handed a key as
 * the text of an address, and reads a number out of it itself. Which field of
 * the record that is, the field's own description says.
 */
const readOf = (resource: Resource): GraphRootField => ({
  resource: resource.name,
  operation: "read",
  name: rootNames(resource).read,
  type: named(resource.name),
  description: `One ${nounOf(resource)}, by its ${legible(resource.key.name)}. Null where there is none of that key, and where there is one that is not the caller's to read.`,
  arguments: [{ name: "id", type: named("ID", true) }],
});

// ---- Names that meet --------------------------------------------------------------

type Claim = Readonly<{ name: string; by: string }>;

/** The names more than one thing claims, each with everything that claims it, in the order first claimed. */
const metAmong = (claims: readonly Claim[]): readonly (readonly [string, readonly string[]])[] =>
  [...new Set(claims.map(({ name }) => name))]
    .map(
      (name) => [name, claims.filter((claim) => claim.name === name).map(({ by }) => by)] as const,
    )
    .filter(([, by]) => by.length > 1);

/** One, "a and b", or "a, b and c". */
const sentence = (by: readonly string[]): string =>
  by.length <= 2 ? by.join(" and ") : `${by.slice(0, -1).join(", ")} and ${by[by.length - 1]}`;

/**
 * The names a federated subgraph's schema has from the specification. No name
 * read from a schema comes to one, since a resource's is made in PascalCase.
 * One handed to `graphSchemaOf` may, and the service would then stop as it
 * starts, over a type that is defined twice.
 */
const FEDERATION_NAMES: readonly string[] = [
  "_Any",
  "_Entity",
  "_Service",
  "federation__FieldSet",
  "link__Import",
  "link__Purpose",
];

/**
 * Two things of one name. An error and not something left out: what meets
 * here is a resource's own type, its page, or a field of `Query`, and a
 * schema without one of those is a resource a client cannot ask for.
 *
 * A type's name is held whether or not the resource declares it today
 * (`resourceNames`). A name to ask by is held only for a handler the
 * resource has: a resource that is listed and never read has no field for
 * one record, and refusing a project for two fields of one name when it
 * would have one of them is refusing it for nothing. Where a `read` is added
 * later and its name then meets another's, that run is refused, as loudly
 * as this one would have been.
 */
const namesTaken = (resources: readonly Resource[], subgraph: boolean): readonly Diagnostic[] => {
  const types = [
    ...GRAPH_NAMES.map((name) => ({ name, by: "GraphQL itself" })),
    ...(subgraph ? FEDERATION_NAMES : []).map((name) => ({
      name,
      by: "the specification of a federated subgraph",
    })),
    ...resources.flatMap((resource) => {
      const names = resourceNames(resource);

      return [
        { name: names.record, by: `the resource "${resource.name}"` },
        { name: names.page, by: `a page of "${resource.name}"` },
        { name: names.filter, by: `what a list of "${resource.name}" is narrowed by` },
        { name: names.sort, by: `what a list of "${resource.name}" is sorted by` },
        { name: names.sortField, by: `the fields a list of "${resource.name}" is sorted by` },
      ];
    }),
  ];
  const roots = resources.flatMap((resource) => {
    const names = rootNames(resource);

    return [
      ...(supports(resource, "read")
        ? [{ name: names.read, by: `one record of "${resource.name}"` }]
        : []),
      ...(supports(resource, "list")
        ? [{ name: names.list, by: `the list of "${resource.name}"` }]
        : []),
    ];
  });

  return [
    ...metAmong(types).map(([name, by]) => ({
      severity: "error" as const,
      code: "graphql/name-taken" as const,
      message: `The GraphQL schema would have two types called "${name}": ${sentence(by)}. A type has one name, and each resource takes its own with "Page", "Filter", "Sort" and "SortField" after it. Give a resource another "name" in formation.config.json.`,
    })),
    ...metAmong(roots).map(([name, by]) => ({
      severity: "error" as const,
      code: "graphql/name-taken" as const,
      message: `The GraphQL schema would have two fields called "${name}" to ask for: ${sentence(by)}. One record is asked for by its resource's name and a list by its plural. Give a resource another "name" or another "plural" in formation.config.json.`,
    })),
  ];
};

// ---- What is said -----------------------------------------------------------------

const quoted = (path: readonly string[]): string => `"${legible(path.join("."))}"`;

const STILL_SERVED = "The routes carry it as before.";

/** What a reason is given of the name it is about: the name, and what else would have had it. */
type Named = Readonly<{ typeName?: string; sharedWith?: readonly GraphWant[] }>;

/** Another thing that would have had a name, as a sentence names it. */
// Exhaustive on purpose: a new thing that declares a type has to say here what it is called.
const WANTS: Readonly<Record<GraphWant["as"], string>> = {
  type: "the type of",
  enum: "the enum of",
  filter: "the filter input for",
};

/**
 * What is said where a name is nobody's because more than one thing would
 * have had it. It names the others, and says that none has the name. Told
 * that something in the schema has it, a person would look for a type that
 * is not there.
 *
 * Nor is that said of a name that is kept (`type-name-taken`), for the same
 * reason: a resource's names are kept whether or not it declares each today,
 * so `OrderPage` is kept where orders have no list, and no type is called it.
 */
const sharedWords = ({ sharedWith = [] }: Named): string =>
  `as ${sentence(sharedWith.map((want) => `${WANTS[want.as]} ${quoted(want.path)} of ${want.resource}`))} would, and a name ${sharedWith.length <= 1 ? "two would have is given to neither" : "several would have is given to none of them"}`;

// Exhaustive on purpose: a new reason has to say here what a person is told.
const FIELD_WHYS: Readonly<Record<FieldLeftOutWhy, (named: Named) => string>> = {
  name: () =>
    "has a name GraphQL cannot say. A name there is letters, digits and underscores, with no digit first and no two underscores first",
  union: () => "may be one of several shapes, and the schema has no type for such a value yet",
  file: () => "is a file, and the schema has no type for one",
  unsupported: () => "has a shape that could not be read, so there is nothing to type it as",
  "mixed-enum": () =>
    "is a choice among text and numbers together, and a GraphQL field has one type",
  "type-unnamed": () =>
    "is a nested value whose path has no letter from a to z and no digit, so its type has nothing to be called",
  "type-name-taken": ({ typeName }) =>
    `is a nested value whose type would be called "${typeName ?? ""}", a name the schema keeps for something else`,
  "type-name-shared": (said) =>
    `is a nested value whose type would be called "${said.typeName ?? ""}", ${sharedWords(said)}`,
  "nothing-inside": () => "is a nested value, and nothing inside it can be said",
};

const ENUM_WHYS: Readonly<Record<EnumAsTextWhy, (named: Named) => string>> = {
  "option-names": () =>
    "an option is not a name GraphQL's enum can hold (letters, digits and underscores, no digit first, not true, false or null, each once)",
  numbers: () => "its options are numbers, and an enum's values are names",
  "type-unnamed": () =>
    "its path has no letter from a to z and no digit, so the enum has nothing to be called",
  "type-name-taken": ({ typeName }) =>
    `the enum would be called "${typeName ?? ""}", a name the schema keeps for something else`,
  "type-name-shared": (said) =>
    `the enum would be called "${said.typeName ?? ""}", ${sharedWords(said)}`,
};

// Exhaustive on purpose: a new reason a list is not narrowed or sorted by a
// field has to say here what a person is told.
const ARGUMENT_WHYS: Readonly<
  Record<Extract<GraphOmission, { kind: "argument" }>["why"], (named: Named) => string>
> = {
  "type-name-taken": ({ typeName }) =>
    `its input would be called "${typeName ?? ""}", a name the schema keeps for something else. A filter that is not offered cannot be sent, so no list is wider for it.`,
  "type-name-shared": (said) =>
    `its input would be called "${said.typeName ?? ""}", ${sharedWords(said)}. A filter that is not offered cannot be sent, so no list is wider for it.`,
  "kept-word": () =>
    "the fields a list is sorted by are an enum there, and an enum cannot have a value called true, false or null.",
};

// Exhaustive on purpose: a new reason a value cannot be sent has to say here
// what a person is told.
const INPUT_WHYS: Readonly<
  Record<
    InputLeftOutWhy,
    (said: Readonly<{ typeName?: string; needs?: readonly (readonly string[])[] }>) => string
  >
> = {
  "type-name-taken": ({ typeName }) =>
    `its input would be called "${typeName ?? ""}", a name the schema has for something else`,
  requires: ({ needs = [] }) =>
    `it has to hold ${sentence(needs.map(quoted))}, which the schema cannot say`,
  "nothing-inside": () => "nothing inside it can be sent",
};

/** What each write is called where a person is told of it. */
const WRITE_WORDS: Readonly<Record<GraphWrite, string>> = {
  create: "create",
  update: "replace",
  revise: "revise",
  remove: "delete",
};

const MUTATION_WHYS: Readonly<
  Record<
    MutationLeftOutWhy,
    (said: Readonly<{ typeName?: string; needs?: readonly (readonly string[])[] }>) => string
  >
> = {
  "type-name-taken": ({ typeName }) =>
    `its input would be called "${typeName ?? ""}", a name the schema has for something else`,
  requires: ({ needs = [] }) =>
    `it has to be sent ${sentence(needs.map(quoted))}, which the schema cannot say, so it could never succeed`,
  "nothing-to-send": () => "no field of it can be sent, and an input has to have a field",
};

/** What a person is told of one thing the schema does not say. */
// No `default` arm: a new kind of omission has to say here what is told.
export const graphDiagnostic = (omission: GraphOmission): Diagnostic => {
  switch (omission.kind) {
    case "field":
      return {
        severity: "warning",
        code: "graphql/field-left-out",
        message: `${quoted(omission.path)} of ${omission.resource} is left out of the GraphQL schema: it ${FIELD_WHYS[omission.why](omission)}. So is anything its list is narrowed or sorted by through it. ${STILL_SERVED}`,
        path: omission.path,
      };
    case "enum-as-text":
      return {
        severity: "warning",
        code: "graphql/enum-as-text",
        message: `${quoted(omission.path)} of ${omission.resource} is a choice among options, and is ${omission.heldAs} in the GraphQL schema and no enum: ${ENUM_WHYS[omission.why](omission)}. Its description lists the options, and the handlers still hold a value to them. A client that was reading it as an enum has to change if this is new.`,
        path: omission.path,
      };
    case "argument":
      return {
        severity: "warning",
        code: "graphql/argument-left-out",
        message: `A list of ${omission.resource} is ${omission.argument === "filter" ? "narrowed" : "sorted"} by "${legible(omission.field)}" on the routes and not in the GraphQL schema: ${ARGUMENT_WHYS[omission.why](omission)}`,
        path: [omission.field],
      };
    case "reference":
      return {
        severity: "warning",
        code: "graphql/reference-unnamed",
        message: `"${legible(omission.field)}" of ${omission.resource} points at ${omission.to}, and the GraphQL schema has no field for the record itself: ${omission.tried.map((name) => `"${name}"`).join(" and ")} ${omission.tried.length === 1 ? "is" : "are both"} taken by the record's own fields. "${legible(omission.field)}" still holds the key.`,
        path: [omission.field],
      };
    case "resource":
      return {
        severity: "warning",
        code: "graphql/resource-left-out",
        message:
          omission.why === "name"
            ? `${omission.resource} is left out of the GraphQL schema: its name is not one GraphQL can say. ${STILL_SERVED}`
            : `${omission.resource} is left out of the GraphQL schema: not one of its fields can be said there, and a type has to have a field. ${STILL_SERVED}`,
      };
    case "input":
      return {
        severity: "warning",
        code: "graphql/input-left-out",
        message: `${quoted(omission.path)} of ${omission.resource} is read in the GraphQL schema and cannot be sent there: ${INPUT_WHYS[omission.why](omission)}. ${STILL_SERVED}`,
        path: omission.path,
      };
    case "mutation":
      return {
        severity: "warning",
        code: "graphql/mutation-left-out",
        message: `The GraphQL schema has no mutation to ${WRITE_WORDS[omission.operation]} ${omission.resource}: ${MUTATION_WHYS[omission.why](omission)}. ${STILL_SERVED}`,
      };
    case "version":
      return {
        severity: "warning",
        code: "graphql/version-unnamed",
        message: `The GraphQL schema has no field for the version of ${omission.resource}: "${omission.field}" is taken by the record's own fields. A mutation still takes \`ifMatch\`, and the version to send is the \`ETag\` the routes answer the record with.`,
      };
    case "entity":
      return {
        severity: "warning",
        code: "graphql/entity-unkeyed",
        message: `${omission.resource} is no entity of the subgraph: its key is "${legible(omission.field)}", which is not a name GraphQL can say, and a gateway asks for a record by its key. Its own fields of \`Query\` are served as before.`,
        path: [omission.field],
      };
  }
};

// ---- Resources to a schema --------------------------------------------------------

/** Every type a type names, however deep in lists. */
const namedIn = (type: GraphType): string => (type.kind === "named" ? type.name : namedIn(type.of));

// No `default` arm: a new kind of definition has to say here what it names.
const namesUsed = (definition: GraphDefinition): readonly string[] => {
  switch (definition.kind) {
    case "type":
      return definition.fields.flatMap((field) => [
        namedIn(field.type),
        ...field.arguments.map((argument) => namedIn(argument.type)),
      ]);
    case "input":
      return definition.fields.map((field) => namedIn(field.type));
    case "enum":
    case "scalar":
      return [];
  }
};

/**
 * A project's resources as one schema, or why there is none.
 *
 * There is none where two things would have one name (`graphql/name-taken`,
 * which lists the names GraphQL keeps for itself among them), and where
 * nothing is left to ask for (`graphql/nothing-to-ask`): no resource has a
 * record to read or a list, or every one that has is left out whole. A
 * schema has to have a `Query`, and a `Query` a field. Everything else is a
 * schema, with what it does not say beside it as warnings.
 *
 * As a subgraph's it is the same schema with its entities beside it, so what a
 * project serves does not change with the word, and only what a gateway is
 * told does. No name of the specification's can meet one of a resource's:
 * every one begins with an underscore or has two in it, and a resource's name
 * and a nested value's type are words put together without any.
 */
export const graphSchemaOf = (
  resources: readonly Resource[],
  { subgraph = false }: GraphSchemaOptions = {},
): Outcome<GraphSchema> => {
  const sayable = resources.filter((resource) => isGraphName(resource.name));
  const taken = namesTaken(sayable, subgraph);

  if (taken.length > 0) return failed(taken);

  // A name a resource takes always stands. A name two nested values, two
  // choices or two fields' filters would have is left to neither: which of
  // them a client meant by it would turn on the order of a config.
  //
  // A nested value counts here even where nothing inside it can be said, so
  // that it would have been left out anyway. Were it not counted, the day one
  // of its fields was renamed into something sayable it would start to count,
  // and the other field would lose a type that clients were already reading.
  const kept = new Set([
    ...GRAPH_NAMES,
    ...(subgraph ? FEDERATION_NAMES : []),
    ...sayable.flatMap((resource) => Object.values(resourceNames(resource))),
  ]);
  const wanted = sayable.flatMap((resource): readonly Wanted[] => [
    ...resource.fields
      .filter((field) => isGraphName(fieldName(field)))
      .flatMap((field) => namesDeclared(resource, field.shape, [fieldName(field)], field.path)),
    ...narrowedBy(resource)
      .filter(({ name }) => isGraphName(name))
      .map(({ name }) => ({
        name: filterNameOf(resource, name),
        resource: resource.name,
        path: [name],
        as: "filter" as const,
      })),
  ]);
  const standing = (name: string): Standing => {
    const by = wanted.filter((one) => one.name === name);

    return kept.has(name)
      ? { kind: "taken" }
      : by.length === 1
        ? { kind: "free" }
        : { kind: "shared", by };
  };

  // What a write's input would be called is asked after all of that, and takes
  // nothing from it: a name that is read is one a client may be reading by
  // now (`writeNames`).
  const read: ReadonlySet<string> = new Set([...kept, ...wanted.map((one) => one.name)]);
  const isRead = (name: string): boolean => read.has(name);

  const owned = resources.map((resource) => ownOf(resource, standing));
  const graphed = owned.filter((own) => unsaid(own).length === 0);
  const built = graphed.map((own) => {
    const { resource } = own;
    const follows = followed(
      own,
      graphed.map((one) => one.resource),
    );
    const list = supports(resource, "list") ? [listOf(own, standing)] : [];
    // The version of a record has a field where nothing else in its type is
    // called that, one the schema left out among them: the word is then its.
    const called = [
      resource.key.name,
      ...resource.fields.map(fieldName),
      ...[...follows.fields.values()].map((field) => field.name),
    ];
    const versionable = !called.includes(VERSION_FIELD);
    const writes = writesOf(own, { resource, standing, isRead }, versionable);
    const conditional = writes.mutation.some((field) =>
      field.arguments.some((argument) => argument.name === "ifMatch"),
    );
    const versioned = conditional && versionable;
    // What a gateway could ask for a record of this resource by, where there is
    // anything to answer it, and whether the type has the field to say it in.
    const key = resource.key.name;
    const joined = subgraph && supports(resource, "read");
    const keyed = fieldsOf(own).some((field) => field.name === key);

    return {
      entities: joined && keyed ? [{ resource: resource.name, key }] : [],
      definitions: [
        {
          kind: "type" as const,
          name: resource.name,
          ...describedBy(resource.description),
          // The record a field points at, straight after the field that
          // holds its key.
          fields: [
            ...fieldsOf(own).flatMap((field) => {
              const follow = follows.fields.get(field.name);

              return follow === undefined ? [field] : [field, follow];
            }),
            ...(versioned ? [versionFieldOf(resource)] : []),
          ],
        },
        ...own.drafted.flatMap((one) => one.definitions),
        ...list.flatMap((one) => one.definitions),
        ...writes.definitions,
      ],
      mutation: writes.mutation,
      versions: versioned ? [{ type: resource.name, name: VERSION_FIELD }] : [],
      query: [
        ...(supports(resource, "read") ? [readOf(resource)] : []),
        ...list.map((one) => one.root),
      ],
      follows: [...follows.fields].map(([by, field]): GraphFollow => ({
        type: resource.name,
        name: field.name,
        by,
        resource: namedIn(field.type),
      })),
      omissions: [
        ...own.drafted.flatMap((one) => one.omissions),
        ...follows.omissions,
        ...list.flatMap((one) => one.omissions),
        ...writes.omissions,
        ...(conditional && !versionable
          ? [{ kind: "version" as const, resource: resource.name, field: VERSION_FIELD }]
          : []),
        ...(joined && !keyed
          ? [{ kind: "entity" as const, resource: resource.name, field: key }]
          : []),
      ],
    };
  });
  const query = built.flatMap((one) => one.query);
  const mutation = built.flatMap((one) => one.mutation);
  const omissions = [...owned.flatMap(unsaid), ...built.flatMap((one) => one.omissions)];

  if (query.length === 0) {
    // Two causes, and the way out of one is no way out of the other. Where a
    // resource does read, it is here because it was left out whole, and
    // telling its author to give a resource a "read" would send them to add
    // what is already there.
    const reads = resources.some((one) => supports(one, "read") || supports(one, "list"));

    return failed([
      {
        severity: "error",
        code: "graphql/nothing-to-ask",
        message: reads
          ? 'The GraphQL schema would have nothing to ask for: every resource in it with a "read" or a "list" among its operations is left out of the schema, each for the reason given after this, and a schema needs one field to query. Rename a field so that GraphQL can say it, or the resource where its own name is the reason, or set "graphql" to "none".'
          : 'The GraphQL schema would have nothing to ask for: no resource in it has a "read" or a "list" among its operations, and a schema needs one field to query. Give a resource one of the two, or set "graphql" to "none".',
      },
      ...omissions.map(graphDiagnostic),
    ]);
  }

  const definitions = built.flatMap((one) => one.definitions);
  const used = new Set([
    ...definitions.flatMap(namesUsed),
    ...[...query, ...mutation].flatMap((field) => [
      namedIn(field.type),
      ...field.arguments.map((argument) => namedIn(argument.type)),
    ]),
  ]);

  return ok(
    {
      definitions: [...SCALARS.filter(({ name }) => used.has(name)), ...definitions],
      query,
      mutation,
      versions: built.flatMap((one) => one.versions),
      follows: built.flatMap((one) => one.follows),
      ...(subgraph ? { subgraph: { entities: built.flatMap((one) => one.entities) } } : {}),
      omissions,
    },
    omissions.map(graphDiagnostic),
  );
};

// ---- A schema to its text ---------------------------------------------------------

/**
 * Text as a GraphQL string: in quotes, on one line, escaped.
 *
 * What a schema says of itself is its author's text and goes nowhere but
 * between these quotes. JSON's escapes are GraphQL's (a quote, a backslash, a
 * control character, a `\u` and four digits), so the text is written as JSON
 * writes it, with every character nobody can see written as its escape too
 * (`jsonText`). Never a block string: its only escape is for three quotes,
 * and what ends one would have to be found by this module and not by a rule
 * of the language.
 *
 * Half of a surrogate pair is taken out first. It is no character, JSON
 * writes it as an escape, and GraphQL refuses that escape: one in a
 * description would make the whole document unreadable.
 */
export const graphString = (text: string): string => jsonText(text.replace(/\p{Cs}/gu, ""));

const typeText = (type: GraphType): string =>
  `${type.kind === "named" ? type.name : `[${typeText(type.of)}]`}${type.required ? "!" : ""}`;

const INDENT = "  ";

const descriptionLines = (description: string | undefined, indent: string): readonly string[] =>
  description === undefined ? [] : [`${indent}${graphString(description)}`];

/**
 * A field as its lines. Arguments that are described are one to a line, each
 * under its description. Arguments none of which is, are on the field's own
 * line: `thread(id: ID!): Thread`.
 *
 * Which is also how Prettier lays a document out, for a description of any
 * length, so the text is the file as a formatter would leave it and need
 * not be put through one. It must not be: Prettier writes a description back
 * with its escapes undone (3.9.6), a tab as a tab and a zero-width space as
 * itself, and a carriage return as one, which ends the string early.
 */
const fieldLines = (field: GraphField): readonly string[] => [
  ...descriptionLines(field.description, INDENT),
  ...(field.arguments.every((argument) => argument.description === undefined)
    ? [
        `${INDENT}${field.name}${
          field.arguments.length === 0
            ? ""
            : `(${field.arguments.map((argument) => `${argument.name}: ${typeText(argument.type)}`).join(", ")})`
        }: ${typeText(field.type)}`,
      ]
    : [
        `${INDENT}${field.name}(`,
        ...field.arguments.flatMap((argument) => [
          ...descriptionLines(argument.description, `${INDENT}${INDENT}`),
          `${INDENT}${INDENT}${argument.name}: ${typeText(argument.type)}`,
        ]),
        `${INDENT}): ${typeText(field.type)}`,
      ]),
];

/**
 * A definition as its lines. `key` is the field a gateway may ask for a record
 * of a type by, where the type is an entity.
 */
// No `default` arm: a new kind of definition has to say here how it is written.
const definitionLines = (definition: GraphDefinition, key?: string): readonly string[] => {
  const described = descriptionLines(definition.description, "");

  switch (definition.kind) {
    case "scalar":
      return [...described, `scalar ${definition.name}`];
    case "enum":
      return [
        ...described,
        `enum ${definition.name} {`,
        ...definition.values.map((value) => `${INDENT}${value}`),
        "}",
      ];
    case "type":
      return [
        ...described,
        `type ${definition.name}${key === undefined ? "" : ` @key(fields: ${graphString(key)})`} {`,
        ...definition.fields.flatMap(fieldLines),
        "}",
      ];
    case "input":
      return [
        ...described,
        `input ${definition.name} {`,
        ...definition.fields.flatMap((field) => [
          ...descriptionLines(field.description, INDENT),
          `${INDENT}${field.name}: ${typeText(field.type)}${field.fallback === undefined ? "" : ` = ${field.fallback}`}`,
        ]),
        "}",
      ];
  }
};

/** The fields of a root type as the document has them: without the handler each asks. */
const rootFields = (fields: readonly GraphField[]): readonly GraphField[] =>
  fields.map(({ name, type, description, arguments: asked }) => ({
    name,
    type,
    ...(description === undefined ? {} : { description }),
    arguments: asked,
  }));

/**
 * What the document says of `Mutation`: the one thing a client may take for
 * granted of several writes in one request, and may not.
 */
const MUTATION_NOTE =
  "Each field is a write of its own, in a transaction of its own, and they are made one after another in the order they are asked for. A request with several is not atomic: one that is refused leaves the ones before it made, and the ones after it are made too. A request that fails (a status of 500) makes none after the one that failed, and those before it stand.";

/**
 * Which specification a subgraph's schema is written to, and what it takes of
 * it. Version 2.3: `@key` is all that is used, and 2.3 is the first version
 * whose `@key` may stand on an interface too, which a typed union would want.
 * The lowest version that says everything is the one to name, since a gateway
 * that composes any later one composes it, and one that is behind may not
 * compose a later one.
 */
const LINK =
  'extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])';

/**
 * A schema as the text of a schema document: each definition in the order
 * the schema has them, then `Query`, and `Mutation` last where anything can
 * be written.
 *
 * A subgraph's begins with the version of the specification it is written to,
 * and has each entity's key on its type. This is the text a gateway is
 * answered, and holds nothing that is only there for a library to build a
 * schema from: see `graphFederationText`.
 */
export const graphSchemaText = (schema: GraphSchema): string => {
  const keys = new Map(
    (schema.subgraph?.entities ?? []).map(({ resource, key }) => [resource, key] as const),
  );
  const definitions: readonly GraphDefinition[] = [
    ...schema.definitions,
    { kind: "type" as const, name: "Query", fields: rootFields(schema.query) },
    ...(schema.mutation.length === 0
      ? []
      : [
          {
            kind: "type" as const,
            name: "Mutation",
            description: MUTATION_NOTE,
            fields: rootFields(schema.mutation),
          },
        ]),
  ];

  return `${[
    ...(schema.subgraph === undefined ? [] : [LINK]),
    ...definitions.map((definition) =>
      definitionLines(definition, keys.get(definition.name)).join("\n"),
    ),
  ].join("\n\n")}\n`;
};

/**
 * What has to be read after a subgraph's schema for it to be one that runs:
 * the specification's own definitions, as it gives them, and the two fields of
 * `Query` a gateway asks. Nothing for a schema that is no subgraph's.
 *
 * Only what this schema uses. There is no `@shareable`, `@external` or
 * `@requires` here, since nothing written from a resource says one. And where
 * there is no entity there is no `_Entity`, which would be a union of nothing
 * and is not GraphQL, and so no `_entities`: the specification says the same.
 */
export const graphFederationText = ({ subgraph }: Pick<GraphSchema, "subgraph">): string =>
  subgraph === undefined
    ? ""
    : `${[
        "directive @link(url: String!, as: String, for: link__Purpose, import: [link__Import]) repeatable on SCHEMA",
        "scalar link__Import",
        "enum link__Purpose {\n  SECURITY\n  EXECUTION\n}",
        "type _Service {\n  sdl: String!\n}",
        "extend type Query {\n  _service: _Service!\n}",
        ...(subgraph.entities.length === 0
          ? []
          : [
              "directive @key(fields: federation__FieldSet!, resolvable: Boolean = true) repeatable on OBJECT | INTERFACE",
              "scalar federation__FieldSet",
              "scalar _Any",
              `union _Entity = ${subgraph.entities.map(({ resource }) => resource).join(" | ")}`,
              "extend type Query {\n  _entities(representations: [_Any!]!): [_Entity]!\n}",
            ]),
      ].join("\n\n")}\n`;
