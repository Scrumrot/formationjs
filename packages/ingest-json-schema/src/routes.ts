import type { Held, RemoteList, RemotePaging, RemoteRecord, RemoteRoutes } from "@formationjs/core";
import { legible } from "@formationjs/core";

import type { JsonRecord } from "./select.js";
import { isRecord, own, resolvePointer } from "./select.js";

/**
 * Which of an API's operations are about one of its schemas.
 *
 * Read off what each operation says it answers with, and never off a path's
 * words: `/people` that answers with a list of `Contact` is where contacts
 * are, and `/contacts` that answers with something else is not. What cannot be
 * told that way is left out with a reason. A client that guessed would compile,
 * and be wrong the first time somebody pressed a button.
 */

export type RoutesRead =
  | Readonly<{
      kind: "found";
      routes: RemoteRoutes;
      /** Operations on those paths that cannot be called as documented, and why. */
      passedOver: readonly string[];
    }>
  | Readonly<{ kind: "none"; message: string }>;

// A chain of references longer than this is a circle, or might as well be.
const MOST_STEPS = 32;

/** What a node is once its local references are followed. */
const followed = (document: unknown, node: unknown, steps = MOST_STEPS): unknown => {
  const ref = isRecord(node) ? own(node, "$ref") : undefined;

  return typeof ref !== "string"
    ? node
    : steps === 0 || !ref.startsWith("#")
      ? undefined
      : followed(document, resolvePointer(document, ref), steps - 1);
};

const member = (document: unknown, node: unknown, key: string): unknown =>
  isRecord(node) ? followed(document, own(node, key)) : undefined;

const recordAt = (document: unknown, node: unknown, key: string): JsonRecord => {
  const found = member(document, node, key);

  return isRecord(found) ? found : {};
};

// `application/json; charset=utf-8` and `application/problem+json` alike.
const isJson = (type: string): boolean => /^application\/(.+\+)?json\b/i.test(type);

/** The schema a body is described by: OpenAPI 3's by media type, or Swagger 2's own. */
const bodySchema = (document: unknown, body: unknown): unknown => {
  const content = recordAt(document, body, "content");
  const json = Object.keys(content).find(isJson);

  return json === undefined
    ? member(document, body, "schema")
    : member(document, content[json], "schema");
};

type Answer = Readonly<{ status: number; schema: unknown }>;

/** What an operation answers when it has done what it was asked. */
const answersOf = (document: unknown, operation: JsonRecord): readonly Answer[] =>
  Object.entries(recordAt(document, operation, "responses"))
    .filter(([status]) => /^2\d\d$/.test(status))
    .map(([status, response]) => ({
      status: Number(status),
      schema: bodySchema(document, followed(document, response)),
    }));

const propertiesOf = (
  document: unknown,
  schema: unknown,
): readonly (readonly [string, unknown])[] =>
  Object.entries(recordAt(document, schema, "properties")).map(([name, property]) => [
    name,
    followed(document, property),
  ]);

type Names = Readonly<{ all: readonly string[]; required: readonly string[] }>;

/** The members an object has, its parts' (`allOf`) included, and which it must have. */
const namesOf = (document: unknown, schema: unknown, steps = MOST_STEPS): Names => {
  const parts = isRecord(schema) ? own(schema, "allOf") : undefined;
  const required = isRecord(schema) ? own(schema, "required") : undefined;
  const inParts =
    steps === 0 || !Array.isArray(parts)
      ? []
      : parts.map((part: unknown) => namesOf(document, followed(document, part), steps - 1));

  return {
    all: [
      ...Object.keys(recordAt(document, schema, "properties")),
      ...inParts.flatMap((part) => part.all),
    ],
    required: [
      ...(Array.isArray(required) ? required : []).filter(
        (name): name is string => typeof name === "string",
      ),
      ...inParts.flatMap((part) => part.required),
    ],
  };
};

/** What an operation's body holds: OpenAPI 3's `requestBody`, or Swagger 2's parameter. */
const bodyOf = (document: unknown, operation: JsonRecord): Names => {
  const parameters = own(operation, "parameters");
  const inBody = (Array.isArray(parameters) ? parameters : [])
    .map((entry: unknown) => followed(document, entry))
    .find((entry) => isRecord(entry) && own(entry, "in") === "body");

  return namesOf(
    document,
    bodySchema(document, inBody ?? member(document, operation, "requestBody")),
  );
};

/**
 * What an operation takes its body as, where the document says and none of it
 * is JSON; nothing where some of it is, or where the document does not say.
 *
 * A generated client sends JSON and nothing else. A body described only as a
 * form had no schema found for it (the one looked for is the JSON one), so
 * nothing it required was seen to be missing, and a `create` was written that
 * sent what the API does not read.
 */
const sentOtherwise = (document: unknown, operation: JsonRecord): readonly string[] => {
  const stated = Object.keys(
    recordAt(document, member(document, operation, "requestBody"), "content"),
  );
  // Swagger 2: fields of a form are parameters, and what a body is sent as is
  // a list on the operation, or on the document for every operation.
  const parameters = own(operation, "parameters");
  const places = (Array.isArray(parameters) ? parameters : []).map((entry: unknown) => {
    const parameter = followed(document, entry);

    return isRecord(parameter) ? own(parameter, "in") : undefined;
  });
  const consumed =
    own(operation, "consumes") ?? (isRecord(document) ? own(document, "consumes") : undefined);
  const consumes = (Array.isArray(consumed) ? consumed : []).filter(
    (type: unknown): type is string => typeof type === "string",
  );
  const types =
    stated.length > 0
      ? stated
      : places.includes("formData")
        ? consumes.length > 0
          ? consumes
          : ["a form"]
        : places.includes("body")
          ? consumes
          : [];

  return types.some(isJson) ? [] : types;
};

/** Whether a schema is the record: the same one, or a wrapper that adds nothing (`allOf` of one). */
const isThe = (document: unknown, record: unknown, schema: unknown): boolean => {
  const parts = isRecord(schema) ? own(schema, "allOf") : undefined;

  return (
    schema === record ||
    (Array.isArray(parts) && parts.length === 1 && followed(document, parts[0]) === record)
  );
};

const isListOf = (document: unknown, record: unknown, schema: unknown): boolean =>
  isThe(document, record, member(document, schema, "items"));

type Found = Readonly<{ at: Held }>;

/**
 * Where in an answer what is looked for is: the whole of it, or the one member
 * that is it. Two members that both are say nothing of which is meant.
 */
const placeOf = (
  document: unknown,
  schema: unknown,
  wanted: (schema: unknown) => boolean,
): Found | undefined => {
  if (wanted(schema)) return { at: undefined };

  const holding = propertiesOf(document, schema).filter(([, property]) => wanted(property));
  const [only] = holding;

  return holding.length === 1 && only !== undefined ? { at: only[0] } : undefined;
};

type Parameter = Readonly<{ name: string; in: string; required: boolean; schema: JsonRecord }>;

const parametersOf = (
  document: unknown,
  path: JsonRecord,
  operation: JsonRecord,
): readonly Parameter[] => {
  const read = (holder: JsonRecord): readonly Parameter[] => {
    const listed = own(holder, "parameters");

    return (Array.isArray(listed) ? listed : []).flatMap((entry: unknown) => {
      const parameter = followed(document, entry);
      const name = isRecord(parameter) ? own(parameter, "name") : undefined;
      const place = isRecord(parameter) ? own(parameter, "in") : undefined;

      return isRecord(parameter) && typeof name === "string" && typeof place === "string"
        ? [
            {
              name,
              in: place,
              required: own(parameter, "required") === true,
              // Swagger 2 writes a parameter's rules on the parameter.
              schema: { ...parameter, ...recordAt(document, parameter, "schema") },
            },
          ]
        : [];
    });
  };
  const stated = read(operation);

  // An operation's own parameter stands in for its path's of the same name.
  return [
    ...read(path).filter(
      (shared) => !stated.some((one) => one.name === shared.name && one.in === shared.in),
    ),
    ...stated,
  ];
};

// The names paging goes by, as they are compared: `per_page`, `perPage` and
// `per-page` are one word. Only names that mean nothing else in a query.
const plain = (name: string): string => name.replace(/[^a-z]/gi, "").toLowerCase();
const SIZES: readonly string[] = ["limit", "perpage", "pagesize", "size", "take", "count"];
const OFFSETS: readonly string[] = ["offset", "skip"];
const PAGES: readonly string[] = ["page", "pagenumber", "pageno"];
const TOTALS: readonly string[] = ["total", "totalcount", "totalitems", "totalresults", "count"];

/**
 * Whether a parameter's schema is of a number: it says so, or says nothing of
 * its type and lists no values (plenty of documents state a name and no more).
 */
const isCount = (schema: JsonRecord): boolean => {
  const type = own(schema, "type");
  const types: readonly unknown[] = Array.isArray(type) ? type : type === undefined ? [] : [type];

  return types.length === 0
    ? !Array.isArray(own(schema, "enum"))
    : types.includes("integer") || types.includes("number");
};

const pagingOf = (query: readonly Parameter[]): RemotePaging => {
  const named = (names: readonly string[]): Parameter | undefined =>
    query.find((parameter) => names.includes(plain(parameter.name)));
  // Of the ones that are counted. `size` of `S`, `M` or `L` is a filter of
  // what is listed, and `page` as text is a mark to go on from: taken for
  // paging by their names, the list was asked for with numbers in them.
  const counted = (parameter: Parameter | undefined): Parameter | undefined =>
    parameter !== undefined && isCount(parameter.schema) ? parameter : undefined;
  const size = counted(named(SIZES));
  const offset = counted(named(OFFSETS));
  const page = counted(named(PAGES));
  const maximum = size?.schema["maximum"];
  const most =
    typeof maximum === "number" && Number.isInteger(maximum) && maximum > 0
      ? { most: maximum }
      : {};

  return size !== undefined && offset !== undefined
    ? { kind: "offset", limit: size.name, offset: offset.name, ...most }
    : size !== undefined && page !== undefined
      ? {
          kind: "page",
          page: page.name,
          size: size.name,
          // Pages are counted from one unless the document says that there is a page 0.
          first: page.schema["minimum"] === 0 || page.schema["default"] === 0 ? 0 : 1,
          ...most,
        }
      : { kind: "whole" };
};

const totalOf = (document: unknown, schema: unknown): string | undefined =>
  propertiesOf(document, schema).find(
    ([name, property]) =>
      TOTALS.includes(plain(name)) &&
      isRecord(property) &&
      ["integer", "number"].includes(String(property["type"])),
  )?.[0];

/** Parameters a caller has to send and this client has no value for. */
const demanded = (parameters: readonly Parameter[], given: readonly string[]): readonly string[] =>
  parameters
    .filter((one) => one.required && ["query", "header"].includes(one.in))
    .map((one) => one.name)
    .filter((name) => !given.includes(name));

type Read<T> = Readonly<{ kind: "ok"; value: T }> | Readonly<{ kind: "unfit"; reason: string }>;

const unfit = (reason: string): Read<never> => ({ kind: "unfit", reason });

const listOf = (
  document: unknown,
  record: unknown,
  path: JsonRecord,
  operation: JsonRecord,
): Read<RemoteList> => {
  const held = answersOf(document, operation).flatMap((answer) => {
    const place = placeOf(document, answer.schema, (one) => isListOf(document, record, one));

    return place === undefined ? [] : [{ ...answer, ...place }];
  });
  const [first] = held;

  if (first === undefined) return unfit("does not answer with a list of them");

  const query = parametersOf(document, path, operation);
  const paging = pagingOf(query.filter((one) => one.in === "query"));
  const paged: readonly string[] =
    paging.kind === "offset"
      ? [paging.limit, paging.offset]
      : paging.kind === "page"
        ? [paging.page, paging.size]
        : [];
  const missing = demanded(query, paged);
  const total = first.at === undefined ? undefined : totalOf(document, first.schema);

  return missing.length > 0
    ? unfit(`cannot be asked without ${missing.join(", ")}`)
    : {
        kind: "ok",
        value: {
          statuses: held.filter((one) => one.at === first.at).map((one) => one.status),
          items: first.at,
          ...(total === undefined ? {} : { total }),
          paging,
          parameters: query
            .filter((one) => one.in === "query" && !paged.includes(one.name))
            .map((one) => one.name),
        },
      };
};

const recordOf = (
  document: unknown,
  record: unknown,
  path: JsonRecord,
  operation: JsonRecord,
): Read<RemoteRecord> => {
  const held = answersOf(document, operation).flatMap((answer) => {
    const place = placeOf(document, answer.schema, (one) => isThe(document, record, one));

    return place === undefined ? [] : [{ status: answer.status, ...place }];
  });
  const [first] = held;
  const missing = demanded(parametersOf(document, path, operation), []);

  return first === undefined
    ? unfit("does not answer with the record")
    : missing.length > 0
      ? unfit(`cannot be asked without ${missing.join(", ")}`)
      : {
          kind: "ok",
          value: {
            statuses: held.filter((one) => one.at === first.at).map((one) => one.status),
            record: first.at,
          },
        };
};

/**
 * An operation that is sent a body and answers with the record. The form that
 * fills the body is drawn from the record, so one that has to hold something
 * the record does not (a password) could only ever be refused.
 */
const writeOf = (
  document: unknown,
  record: unknown,
  path: JsonRecord,
  operation: JsonRecord,
): Read<RemoteRecord> => {
  const known = namesOf(document, record).all;
  const missing = bodyOf(document, operation).required.filter((name) => !known.includes(name));
  const otherwise = sentOtherwise(document, operation);

  return otherwise.length > 0
    ? unfit(
        `takes its body as ${otherwise.map((type) => legible(type)).join(", ")} and not as JSON, which is all a generated client sends`,
      )
    : missing.length > 0
      ? unfit(`has to be sent ${missing.join(", ")}, which the record does not have`)
      : recordOf(document, record, path, operation);
};

const deleteOf = (
  document: unknown,
  path: JsonRecord,
  operation: JsonRecord,
): Read<NonNullable<RemoteRoutes["delete"]>> => {
  const statuses = answersOf(document, operation).map((answer) => answer.status);
  const missing = demanded(parametersOf(document, path, operation), []);

  return missing.length > 0
    ? unfit(`cannot be asked without ${missing.join(", ")}`)
    : { kind: "ok", value: { statuses: statuses.length === 0 ? [200, 204] : statuses } };
};

type Path = Readonly<{ path: string; item: JsonRecord }>;

const trimmed = (path: string): string => path.replace(/\/+$/, "");
const hasParameter = (path: string): boolean => /[{}]/.test(path);

// A collection's path is written into generated code as it stands, inside a
// template literal and a comment, and the document is somebody else's. So it
// is one of the characters an address is ordinarily made of, and nothing that
// could end either (a backtick, `${`, `*/`).
//
// And it is under where the API is mounted, which a client is told once
// (`api.url`) and puts in front of it. Every character of `/../admin` is one
// an address is made of, and an address with that in it is not under what is
// in front of it: `https://partner.example/api/../admin` is asked for as
// `https://partner.example/admin`. So no segment is one that an address is
// resolved by and does not have (`climbs`).
const isPlainPath = (path: string): boolean => /^(\/[\w.~%:@+-]+)+$/.test(path) && !climbs(path);

/**
 * Whether a path has a segment that is `.` or `..`, as a URL reads one: a
 * dot written `%2e` or `%2E` is the same dot, and `.%2e` climbs as `..` does.
 */
const climbs = (path: string): boolean =>
  path.split("/").some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment));

/** The path of one record of a collection: the collection's, and one parameter. */
const oneOf = (paths: readonly Path[], collection: string): Path | undefined =>
  paths.find(
    ({ path }) =>
      trimmed(path).startsWith(`${collection}/`) &&
      /^\{[^{}/]+\}$/.test(trimmed(path).slice(collection.length + 1)),
  );

export const routesOf = (document: unknown, schema: unknown): RoutesRead => {
  const record = followed(document, schema);
  const paths: readonly Path[] = Object.entries(recordAt(document, document, "paths")).flatMap(
    ([path, item]) => {
      const found = followed(document, item);

      return isRecord(found) ? [{ path, item: found }] : [];
    },
  );

  if (paths.length === 0) return { kind: "none", message: "The document describes no paths." };

  // A reference that leads nowhere is `undefined`, and so is the schema of an
  // answer with no body: compared, every 204 would answer with the record.
  if (!isRecord(record)) {
    return { kind: "none", message: "The schema is a reference that leads nowhere." };
  }

  const operationAt = (path: Path | undefined, method: string): JsonRecord | undefined => {
    const operation = path === undefined ? undefined : own(path.item, method);

    return isRecord(operation) ? operation : undefined;
  };
  const answersWithIt = (path: Path, method: string, read: typeof listOf | typeof recordOf) => {
    const operation = operationAt(path, method);

    return operation !== undefined && read(document, record, path.item, operation).kind === "ok";
  };
  // Where the records are: what lists them, what makes one, or what one of them is under.
  const candidates = paths
    .flatMap((path) =>
      answersWithIt(path, "get", listOf) || answersWithIt(path, "post", recordOf)
        ? [trimmed(path.path)]
        : answersWithIt(path, "get", recordOf) && /\/\{[^{}/]+\}$/.test(trimmed(path.path))
          ? [trimmed(path.path).replace(/\/\{[^{}/]+\}$/, "")]
          : [],
    )
    .filter((path, at, all) => all.indexOf(path) === at);
  const usable = candidates.filter(isPlainPath);
  // The one whose records have paths of their own, over a search or a report
  // that lists the same records. Then the shortest, then the first written.
  const [collection] = [...usable].sort(
    (a, b) =>
      Number(oneOf(paths, b) !== undefined) - Number(oneOf(paths, a) !== undefined) ||
      a.length - b.length,
  );

  if (collection === undefined) {
    const [nested] = candidates;

    return {
      kind: "none",
      message:
        nested === undefined
          ? "No path in the document answers with it, alone or in a list."
          : hasParameter(nested)
            ? `It is only found under another record (${legible(nested)}), and a page has no such record to ask under.`
            : climbs(nested)
              ? `It is only found at ${legible(nested)}, which leaves where the API is mounted: a segment of it is "." or "..". A client puts the API's address in front of a path, and this one would be asked for somewhere else.`
              : `It is only found at ${legible(nested)}, which is not a path that can be written into code.`,
    };
  }

  const all = paths.find(({ path }) => trimmed(path) === collection);
  const single = oneOf(paths, collection);
  const passed = <T>(
    path: Path | undefined,
    method: string,
    read: (item: JsonRecord, operation: JsonRecord) => Read<T>,
  ): Readonly<{ value?: T; passedOver: readonly string[] }> => {
    const operation = operationAt(path, method);

    if (path === undefined || operation === undefined) return { passedOver: [] };

    const outcome = read(path.item, operation);

    return outcome.kind === "ok"
      ? { value: outcome.value, passedOver: [] }
      : {
          passedOver: [`${method.toUpperCase()} ${legible(path.path)} ${outcome.reason}`],
        };
  };
  const asRecord = (item: JsonRecord, operation: JsonRecord): Read<RemoteRecord> =>
    recordOf(document, record, item, operation);
  const asWrite = (item: JsonRecord, operation: JsonRecord): Read<RemoteRecord> =>
    writeOf(document, record, item, operation);
  const list = passed(all, "get", (item, operation) => listOf(document, record, item, operation));
  const create = passed(all, "post", asWrite);
  const read = passed(single, "get", asRecord);
  const put = passed(single, "put", asWrite);
  const patch = passed(single, "patch", asWrite);
  const remove = passed(single, "delete", (item, operation) => deleteOf(document, item, operation));
  // A form sends every field it has, which is what a PUT asks for and a PATCH allows.
  const update =
    put.value !== undefined
      ? { ...put.value, method: "PUT" as const }
      : patch.value !== undefined
        ? { ...patch.value, method: "PATCH" as const }
        : undefined;

  // Only what is sent by an operation that is called: what a PATCH takes says
  // nothing of a form that is sent by the PUT beside it.
  const sent = [
    ...(create.value === undefined ? [] : [operationAt(all, "post")]),
    ...(update === undefined ? [] : [operationAt(single, update.method.toLowerCase())]),
  ].flatMap((operation) => (operation === undefined ? [] : bodyOf(document, operation).all));
  const accepts = namesOf(document, record).all.filter((name) => sent.includes(name));

  return {
    kind: "found",
    routes: {
      collection,
      ...(list.value === undefined ? {} : { list: list.value }),
      ...(read.value === undefined ? {} : { read: read.value }),
      ...(create.value === undefined ? {} : { create: create.value }),
      ...(update === undefined ? {} : { update }),
      ...(remove.value === undefined ? {} : { delete: remove.value }),
      ...(accepts.length === 0 ? {} : { accepts }),
    },
    passedOver: [list, create, read, ...(update === undefined ? [put, patch] : []), remove].flatMap(
      (one) => one.passedOver,
    ),
  };
};
