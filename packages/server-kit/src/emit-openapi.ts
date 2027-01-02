import { jsonText, splitWords, tsString, startingWithArticle, article } from "@formationjs/core";
import type {
  FilterField,
  FilterKind,
  KeyType,
  NewRecordPlace,
  Operation,
  RangeKind,
  Resource,
} from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  CHANGES_ALL,
  CHANGES_PARAMETER,
  CONTAINS_MAX,
  CURSOR_TEXT_MAX,
  SORT_DESCENDING,
  SORT_PARAMETER,
  changeField,
  containsFields,
  cursorOrders,
  filterFields,
  inputFields,
  newRecordPlace,
  rangeFields,
  sortFields,
  supports,
} from "@formationjs/resource";
import type { SaidSchema } from "@formationjs/schema-zod";
import { saidOfFields } from "@formationjs/schema-zod";

import type { Guard, ServerKitInput } from "./adapters.js";
import {
  CSV_LIMIT,
  CSV_MEDIA_TYPE,
  JSON_MEDIA_TYPE,
  DEFAULT_LIMIT,
  MAX_BODY_BYTES,
  NOT_A_MOVE,
  UNSUPPORTED_ERROR,
  MAX_LIMIT,
  readsBody,
  refusesRequests,
} from "./emit-handlers.js";
import { CSV_ISSUES_SHOWN, MAX_CSV_BYTES, takesCsv } from "./emit-import.js";
import { EVENTS_MEDIA_TYPE, FOLLOW, UNFOLLOWED_PARAMETERS, follows } from "./emit-follow.js";
import { defaulted } from "./emit-model.js";
import { pinned } from "./emit-repository.js";
import type { ServerNames } from "./names.js";
import { MODEL_MODULE, keyText, nounOf } from "./names.js";
import type { Kept } from "./records.js";
import { keptOf, namesCaller } from "./records.js";

/**
 * The OpenAPI module: a resource's routes, described.
 *
 * A description of an API is only worth having if it cannot be wrong, and it
 * has two halves that can go wrong in different ways.
 *
 * What a *body* looks like is the validator's business, and the validator
 * already exists: the routes run it. So the generated module does not restate
 * a schema. It asks the validators for theirs (`z.toJSONSchema`), when the
 * document is asked for, and a field added to the schema is in the document
 * without anything being regenerated.
 *
 * That makes the description unable to fall behind, which is not the same as
 * complete. JSON Schema has no word for a refinement or a transform, so a rule
 * written as one is enforced by the server and absent from the document: a
 * body the document allows can still be answered with a 422. The generated
 * comment says so, because "cannot describe a body the server would refuse"
 * was what it used to say, and for an authored validator it was not true.
 *
 * Asking the validator has one more consequence, and it is the reason for the
 * two helpers the module carries. Zod writes a schema to stand alone: a schema
 * that contains itself refers to `#`, and a part it was given a name for
 * (`.meta({ id })`) is written once under `$defs` and referred to as
 * `#/$defs/<name>`. Both are addressed from the schema's own root. Copied into
 * a document as they are, `#` is the whole document (so anything at all is
 * valid there) and `#/$defs/<name>` is nothing (so the document is invalid).
 * Every reference is therefore respelled from where the schema is put.
 *
 * What the *routes* are (which paths, which statuses) is the handlers'
 * business, and the handlers are emitted by this kit from the same resource.
 * That half is written here as data, from the same `supports` questions the
 * handlers module asks, so the two are derived together rather than kept in
 * step by hand.
 *
 * OpenAPI 3.1 is the target because it describes a body with JSON Schema
 * itself (draft 2020-12), which is what the validators export. Under 3.0 every
 * schema would have to be translated to a dialect, and a translation is one
 * more thing to be wrong.
 */

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

type PathItem = { readonly [key: string]: Json };

const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });

const body = (description: string, schema: Json): PathItem => ({
  description,
  content: { "application/json": { schema } },
});

/** What a failed request is answered with: `{ "error": "<code>" }`. */
const problem = (description: string, code: string, extra: PathItem = {}): PathItem =>
  body(description, {
    type: "object",
    properties: { error: { const: code }, ...extra },
    required: ["error", ...Object.keys(extra)],
  });

// Exhaustive on purpose: a new key type has to say how it is described.
// Exported for the one other description of a key there is: what a tool that
// reads one record takes (`emitTools`), which says a key as this does.
export const KEY_SCHEMAS: Readonly<Record<KeyType, Json>> = {
  uuid: { type: "string", format: "uuid" },
  // The handlers read digits and nothing looser, so no sign and no fraction.
  integer: { type: "integer", minimum: 0 },
  string: { type: "string" },
};

export const pluralNoun = (resource: Pick<Resource, "plural">): string =>
  splitWords(resource.plural)
    .map((word) => word.toLowerCase())
    .join(" ");

const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Whether a create can find its key taken: only when the client chose the key. */
const canConflict = (resource: Resource): boolean =>
  supports(resource, "create") && resource.key.mintedBy === "client";

/**
 * What is kept of who is calling for a resource with rules (`keptOf`), read
 * here as the handlers read it, so that what is described is what they answer.
 */
const keptBy = (resource: Resource, guard: Guard | undefined): Kept | undefined =>
  guard === undefined ? undefined : keptOf(resource, guard.records);

/**
 * No record with that key. Where not every record is every caller's, that is
 * also the whole answer for a record the caller is not given, and the
 * description says so: a client that read "no such record" as a fact about
 * the key would be wrong, and one told a different status for the two would
 * have been told which keys are somebody's.
 */
const notFound = (resource: Resource, guard?: Guard): Json =>
  problem(
    keptBy(resource, guard)?.read === undefined
      ? `No ${nounOf(resource)} has that key.`
      : `No ${nounOf(resource)} has that key, or none the caller is given: the two are one answer.`,
    "not_found",
  );

const malformed = problem("The body was not JSON.", "malformed");

// The number is the one the handlers module declares and every binding reads
// a body up to, so the description cannot state a limit nothing enforces.
const tooLarge = problem(
  `The body was over ${MAX_BODY_BYTES} bytes, and was not read.`,
  "too_large",
);

/**
 * A body the request did not say was JSON, which was not read: what every
 * route that takes a body answers before it parses one. `both` is a create,
 * which also takes a file of records under its own type. The types are the
 * ones the handlers module declares, and the sentence in the answer is the
 * one it says, so the description is of what is enforced.
 */
const unsupported = (both: boolean): Json =>
  problem(
    both
      ? `The request's \`Content-Type\` was neither \`${JSON_MEDIA_TYPE}\` nor \`${CSV_MEDIA_TYPE}\`, or there was none, and the body was not read. A type that ends in \`+json\` is not \`${JSON_MEDIA_TYPE}\`.`
      : `The request's \`Content-Type\` was not \`${JSON_MEDIA_TYPE}\`, or there was none, and the body was not read. A type that ends in \`+json\` is not \`${JSON_MEDIA_TYPE}\`.`,
    UNSUPPORTED_ERROR,
    { message: { type: "string" } },
  );

const invalid = (names: ServerNames): Json =>
  problem(
    "The body was rejected. Each issue names the value at fault by its dotted path.",
    "invalid",
    { issues: { type: "array", items: ref(names.issueType) } },
  );

/**
 * What a list answers a query it cannot read. Every list has it, narrowed or
 * not: a parameter the list does not have is refused and never passed over.
 */
const unreadable = (names: ServerNames): Json =>
  problem(
    "The query was rejected: a parameter this list does not have, one given more than once, a value its field could not hold, an order it cannot be put in, or a cursor it cannot be read on from. Each issue names the parameter in `path`.",
    "invalid",
    { issues: { type: "array", items: ref(names.issueType) } },
  );

// Exhaustive on purpose: a new kind of filter has to say how it is described.
const FILTER_SCHEMAS: Readonly<Record<FilterKind, Json>> = {
  text: { type: "string" },
  boolean: { type: "boolean" },
  integer: { type: "integer" },
  // In either case: a uuid is the number it spells, and is compared as one.
  uuid: { type: "string", format: "uuid" },
};

/**
 * How a parameter that narrows a list is described: by its kind, and a choice
 * among words with the words, as the record's own schema has them.
 */
const filterSchema = (resource: Resource, { name, kind }: FilterField): Json => {
  const shape = inputFields(resource).find(
    (field) => field.path[field.path.length - 1] === name,
  )?.shape;

  return shape?.kind === "enum"
    ? { type: "string", enum: shape.options.map((option) => option.value) }
    : FILTER_SCHEMAS[kind];
};

// Exhaustive on purpose: a new kind of range has to say how an end of one is
// described. The formats say less than the handlers hold the text to:
// `date-time` allows an offset and a small `z`, and both formats the year
// 0000, all of which are refused. What is taken is in the words beside the
// schema (`RANGE_NOTES`), where a reader looks; a pattern long enough to say
// it would be read by nobody.
const RANGE_SCHEMAS: Readonly<Record<RangeKind, Json>> = {
  integer: { type: "integer" },
  number: { type: "number" },
  date: { type: "string", format: "date" },
  instant: { type: "string", format: "date-time" },
};

/**
 * What a reader of the document cannot tell from a schema: how the text of an
 * end of a range is taken. Nothing for a number, whose schema says it all.
 */
// Exhaustive on purpose, for the same reason.
const RANGE_NOTES: Readonly<Record<RangeKind, string>> = {
  integer: "",
  number: "",
  date: " A day, as YYYY-MM-DD.",
  instant: " A date and time in UTC, ending in Z, compared to the millisecond.",
};

/**
 * The name the document files its one security scheme under. An operation
 * that asks who is calling points at it, and the app's document declares it
 * (`composeAppWith`), so it is declared here once for both to spell.
 */
export const SECURITY_SCHEME = "caller";

/**
 * Whether an operation asks who is calling: the resource has rules, and this
 * operation's is not `anyone`. An operation the rules leave out is described
 * as one that asks, which is how the handlers treat it.
 */
const asks = (guard: Guard | undefined, operation: Operation): boolean =>
  guard !== undefined && guard.access[operation]?.kind !== "anyone";

/** What such an operation says beside its responses: that it takes the document's scheme. */
const secured = (guard: Guard | undefined, operation: Operation): PathItem =>
  asks(guard, operation) ? { security: [{ [SECURITY_SCHEME]: [] }] } : {};

/**
 * The answers such an operation has for a caller who may not: a 401 for one
 * the app could not identify, and a 403 only where roles are asked for, since
 * someone identified is never refused by an operation open to all who are.
 *
 * The 403 does not say which roles would have done. The description is served
 * to whoever asks for it, and who holds what is the app's own business.
 *
 * Record rules add two more ways to it, where they apply: a record the caller
 * is given and that is not theirs to change, and a caller known by a name no
 * record could be kept under. A resource with neither is described in the
 * words it always was.
 */
const refusals = (resource: Resource, guard: Guard | undefined, operation: Operation): PathItem =>
  guard === undefined || !asks(guard, operation)
    ? {}
    : {
        "401": {
          description:
            "The caller could not be identified: nothing was sent to say who it is, or what was sent does not hold.",
          headers: {
            "WWW-Authenticate": {
              description: "What to come back with.",
              schema: { const: guard.challenge },
            },
          },
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { error: { const: "unauthenticated" } },
                required: ["error"],
              },
            },
          },
        },
        ...forbidden(resource, guard, operation),
      };

/** The 403 of an operation, where it has one: see `refusals`. */
const forbidden = (resource: Resource, guard: Guard, operation: Operation): PathItem => {
  const kept = keptBy(resource, guard);
  const why = [
    ...(guard.access[operation]?.kind === "roles" ? ["holds no role this is open to"] : []),
    // A move of the record's state may ask for roles of its own: only of a
    // move the schema lists, and only of an update.
    ...(operation === "update" &&
    movesOf(resource) !== undefined &&
    (guard.moves ?? []).some((move) => move.grant.kind === "roles")
      ? ["holds no role that may move it to the word asked for"]
      : []),
    ...((operation === "update" && kept?.update !== undefined) ||
    (operation === "delete" && kept?.delete !== undefined)
      ? [
          `is given the ${nounOf(resource)}, which is not theirs to ${operation === "delete" ? "delete" : "change"}`,
        ]
      : []),
    ...(namesCaller(kept)[operation]
      ? [
          "is known by a name no record can be kept under (it is too long, or holds what storage cannot)",
        ]
      : []),
  ];

  return why.length === 0
    ? {}
    : { "403": problem(`The caller is identified, and ${why.join(", or ")}.`, "forbidden") };
};

/**
 * A record as it is answered, with its version beside it: the `ETag` a caller
 * sends back as `If-Match`.
 */
const versioned = (description: string, names: ServerNames, more: PathItem = {}): Json => ({
  description,
  headers: {
    ...more,
    ETag: {
      description:
        "The record's version: a tag that is the same exactly when the record is. Send it back as If-Match to write over this record and no other.",
      schema: { type: "string" },
    },
  },
  content: { "application/json": { schema: ref(names.recordType) } },
});

/** The header a write is held to a version by. It is a parameter of each operation that reads it. */
const IF_MATCH: Json = {
  name: "If-Match",
  in: "header",
  required: false,
  description:
    "The version of the record this may write over: the ETag it was read with. Left out, it writes over whatever is there. `*` is any record there is.",
  schema: { type: "string" },
};

const changed = (resource: Resource): Json =>
  problem(
    `The ${nounOf(resource)} is not the one If-Match names: it has been written to since it was read. Nothing was written.`,
    "changed",
  );

/**
 * A record written to every time a write that was held to a version was about
 * to go over it: only where the server can lose that race (`Described`).
 */
const contended = (resource: Resource, described: Described): PathItem =>
  described.reviseConflicts
    ? {
        "409": problem(
          `The ${nounOf(resource)} was written to each time this was about to write. Nothing was written, and the request can be sent again.`,
          "conflict",
        ),
      }
    : {};

/** `{ "error": "referenced", "by": … }`: what points at a record that was to be deleted. */
const referencedSchema = (resource: Resource): Json => ({
  type: "object",
  properties: {
    error: { const: "referenced" },
    by: {
      // Each thing that can point, as the pair it is: a field alone would not
      // say whose, and two resources may call theirs the same.
      oneOf: resource.referencedBy.map((referrer) => ({
        type: "object",
        properties: {
          resource: { const: referrer.from.name },
          field: { const: referrer.field },
        },
        required: ["resource", "field"],
      })),
    },
  },
  required: ["error", "by"],
});

/**
 * A delete's 409. Where another record can point at this one, that is one
 * reason for it, and it has a body of its own. A status has one description,
 * so where the server can also lose a race the two are said together.
 */
const unremoved = (resource: Resource, described: Described): PathItem => {
  const noun = nounOf(resource);

  return !pinned(resource)
    ? contended(resource, described)
    : {
        "409": described.reviseConflicts
          ? body(
              `The ${noun} was not deleted. Either another record still points at it (\`referenced\`, with what points), or it was written to each time this was about to delete it (\`conflict\`), and the request can be sent again.`,
              {
                oneOf: [
                  referencedSchema(resource),
                  {
                    type: "object",
                    properties: { error: { const: "conflict" } },
                    required: ["error"],
                  },
                ],
              },
            )
          : body(
              `Another record still points at the ${noun}, which was not deleted. The answer says what points at it.`,
              referencedSchema(resource),
            ),
      };
};

/** The moves an update is held to: where the resource has a state, and anything updates it. */
const movesOf = (resource: Resource): Resource["moves"] =>
  supports(resource, "update") ? resource.moves : undefined;

/**
 * `{ "error": "not_a_move", … }`: the field that is the record's state, the
 * word it holds, and the words that may follow that one. `from` is any text:
 * a record may hold a word the schema does not know (written by SQL, or from
 * before the schema changed), and that word is what is answered.
 */
const notAMoveSchema = (moves: NonNullable<Resource["moves"]>): Json => ({
  type: "object",
  properties: {
    error: { const: NOT_A_MOVE },
    field: { const: moves.field },
    from: { type: "string", description: "The word the record holds." },
    moves: {
      type: "array",
      items: { enum: moves.words },
      description: "Each word that may follow it. None, where it is where a record ends.",
    },
  },
  required: ["error", "field", "from", "moves"],
});

/**
 * A replace's 409, and a revise's. Where a field of the record is its state,
 * a write that is no move the schema lists is one reason for it, and it has a
 * body of its own: as a delete's has for a record that is pointed at
 * (`unremoved`), and said together with the lost race for the same reason.
 */
const unmoved = (resource: Resource, described: Described): PathItem => {
  const noun = nounOf(resource);
  const moves = movesOf(resource);

  return moves === undefined
    ? contended(resource, described)
    : {
        "409": described.reviseConflicts
          ? body(
              `The ${noun} was not written. Either \`${moves.field}\` may not go from the word it holds to the word asked for (\`${NOT_A_MOVE}\`, with the words that may follow the one held), or the ${noun} was written to each time this was about to write (\`conflict\`), and the request can be sent again.`,
              {
                oneOf: [
                  notAMoveSchema(moves),
                  {
                    type: "object",
                    properties: { error: { const: "conflict" } },
                    required: ["error"],
                  },
                ],
              },
            )
          : body(
              `\`${moves.field}\` may not go from the word the ${noun} holds to the word asked for. Nothing was written. The answer says the words that may follow the one held.`,
              notAMoveSchema(moves),
            ),
      };
};

/** What a write's description says of a state besides, or nothing. */
const moving = (resource: Resource, left: string): string => {
  const moves = movesOf(resource);

  return moves === undefined
    ? ""
    : ` \`${moves.field}\` is the record's state: it changes only to a word that may follow the one held, and stays as it is otherwise. ${left}`;
};

/**
 * What a replace does with a state its body leaves out. Where the schema
 * requires the field there is no such body to speak of: the validator refuses
 * it before any move is asked, and saying it goes back to the start would
 * describe a request that is a 422.
 */
const leftOutOfAReplace = (resource: Resource): string => {
  const moves = movesOf(resource);
  const state = resource.fields.find((field) => field.path[0] === moves?.field);

  return state?.optional === true
    ? `Left out of the body, it is asked to go back to "${moves?.start ?? ""}", the word a record starts as.`
    : "The body has to hold it: one without it is not valid, and nothing is asked to move.";
};

const requestBody = (names: ServerNames): Json => ({
  required: true,
  content: { "application/json": { schema: ref(names.inputType) } },
});

/**
 * A create's body: a record as JSON, or a file of records as CSV, told apart
 * by `Content-Type` alone. OpenAPI ties no answer to the type of the request,
 * so each status a create answers says what it is for either.
 */
const createBody = (resource: Resource, names: ServerNames, files: boolean): Json =>
  files ? recordOrFile(resource, names) : requestBody(names);

const recordOrFile = (resource: Resource, names: ServerNames): Json => ({
  required: true,
  description: `${startingWithArticle(nounOf(resource))} as JSON; or, sent as \`${CSV_MEDIA_TYPE}\`, a file of them to take in: every one, or none. The file is UTF-8, with or without a byte order mark. Its first row names the columns, each a field a create takes, once; a field with no column is left out. Each row after it is a record, read as the list's CSV writes one, with the \`'\` that list puts before a formula taken off. An empty cell leaves its field out, or is null where the field cannot be left out. Up to ${MAX_CSV_BYTES} bytes, and ${CSV_LIMIT} records.`,
  content: {
    "application/json": { schema: ref(names.inputType) },
    [CSV_MEDIA_TYPE]: { schema: { type: "string" } },
  },
});

/** A file's issue: an issue and the row it is on, as a spreadsheet numbers rows. */
const rowIssueSchema: Json = {
  type: "object",
  properties: {
    row: {
      type: "integer",
      minimum: 1,
      description:
        "The row the issue is on, as a spreadsheet numbers it: the row naming the columns is 1, and an empty line counts.",
    },
    path: {
      type: "string",
      description:
        "The column at fault, or the dotted path of the value inside it. Empty for the row as a whole.",
    },
    message: { type: "string" },
  },
  required: ["row", "path", "message"],
};

/**
 * The fields a list sorted by has no cursor, as a description names them:
 * `a`, `a` or `b`, `a`, `b` or `c`. Nothing where every order has one.
 *
 * Named, and not left to be found out: a client that follows `next` to read a
 * whole list would stop after one page of such an order and take it for all.
 */
const offsetOnlyNames = (
  resource: Resource,
  offered: (name: string) => boolean,
): string | undefined => {
  const orders = cursorOrders(resource);
  const names =
    orders.kind === "some"
      ? orders.byOffset.filter(({ name }) => offered(name)).map(({ name }) => `\`${name}\``)
      : [];

  return names.length === 0
    ? undefined
    : names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1] ?? ""}`;
};

/**
 * What the description of `next`, of `after` and of `sort` each say of the
 * orders that have no cursor, where there are any: the same fields, named.
 *
 * `offered` is for a second surface over the same list, which says the same
 * of it in the same words (the GraphQL schema). Such a surface may not offer
 * every sort the routes do, and a description that named a sort nobody can
 * ask for there would send a reader looking for it. Left out, every sort is
 * named, which is what the routes offer.
 */
export const offsetOnlyNotes = (
  resource: Resource,
  offered: (name: string) => boolean = () => true,
): Readonly<{ next: string; after: string; sort: string }> => {
  const names = offsetOnlyNames(resource, offered);

  return names === undefined
    ? { next: "", after: "", sort: "" }
    : {
        next: ` Never under a \`${SORT_PARAMETER}\` by ${names}, which has no cursor: there a page says nothing of what follows it, and \`total\` says how far the list goes.`,
        after: ` Refused under a \`${SORT_PARAMETER}\` by ${names}: no page in that order gives a cursor, and it is read on by \`offset\`.`,
        sort: ` By ${names} the list has no cursor, since a cursor holds the value and text with no maximum length, or one over ${CURSOR_TEXT_MAX} characters, would make it too long to send back: such a list is read on by \`offset\`.`,
      };
};

/**
 * How a list with a cursor is watched for new records, as `after` is
 * described: by where a new record lands in the list's own order
 * (`newRecordPlace`). Reading on from an earlier `next` was once said of
 * every list, and holds only where records are stamped with the moment they
 * were made. With no such stamp a new record is as likely before a place as
 * after it.
 */
const WATCH_NOTES: Readonly<Record<NewRecordPlace, string>> = {
  last: `With no \`${SORT_PARAMETER}\` a new one is usually after the place reached, so to watch a list for new ones read on with no \`${SORT_PARAMETER}\` from an earlier \`next\` and drop what was already seen.`,
  inItsDay: `With no \`${SORT_PARAMETER}\` the list goes by the day each was made and then by its key, so a new one is anywhere among those of its day: to watch a list for new ones, read it again, and not on from a \`next\` that was kept.`,
  anywhere: `With no \`${SORT_PARAMETER}\` the list is in the order of its keys, and a new one lands anywhere in it: to watch a list for new ones, read it again, and not on from a \`next\` that was kept.`,
};

/**
 * Whether the document describes a cursor at all: `after` among a list's
 * parameters and `next` in a page. Not where no order has one
 * (`cursorOrders`). A parameter that is always refused and a property that
 * never comes are left out, and `offset` says why it is the only way on: a
 * client generated from the document then has no cursor to follow, which is
 * what is true.
 */
const describesCursor = (resource: Resource): boolean => cursorOrders(resource).kind !== "none";

/**
 * What the description of a followed list says besides: the third answer its
 * address has, and the two refusals only that answer has. Empty for any other
 * list, whose document is then what it always was.
 *
 * The events are described in words. OpenAPI has no schema for a stream of
 * them, and a schema of the record there would have a generated client wait for
 * the end of an answer that has none and read it as one JSON value.
 */
const followedNotes = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
): Readonly<{
  answer: string;
  after: string;
  parameters: ReturnType<typeof listParameters>;
  content: PathItem;
  refusals: PathItem;
}> => {
  const plural = pluralNoun(resource);
  const change = changeField(resource)?.name;
  const later = {
    headers: {
      "Retry-After": {
        description: "How many seconds to wait before asking to follow again.",
        schema: { type: "integer", minimum: 0 },
      },
    },
  };

  return follows(resource)
    ? {
        answer: ` Or, where \`Accept\` names \`${EVENTS_MEDIA_TYPE}\`, the list followed: the ${plural} it has, oldest first, and then each new one, on a connection that stays open.`,
        after: ` The \`id\` of an event of a followed list is such a place too, and with \`${EVENTS_MEDIA_TYPE}\` either is taken: following goes on from ${FOLLOW.late / 1000} seconds before it, so a few ${plural} are sent again.${change === undefined ? "" : ` The \`id\` of an event of a stream that was asked for changes is two such places with a dot between, and is for following alone: a page refuses it.`}`,
        // Of the stream alone. A tool that lists asks for pages, and is not offered it.
        parameters:
          change === undefined
            ? []
            : [
                {
                  name: CHANGES_PARAMETER,
                  in: "query",
                  description: `Only where \`Accept\` names \`${EVENTS_MEDIA_TYPE}\`; a page refuses it. Asks to be told of the ${plural} that are changed as well as of the new ones. \`${CHANGES_ALL}\` follows from the start of the list, or from \`${AFTER_PARAMETER}\`. A date and time in UTC in its place leaves out what the list had before: only what was made or changed since is sent, by \`${change}\`. That is for whoever has read the list already, and is refused with \`${AFTER_PARAMETER}\`.`,
                  schema: {
                    anyOf: [
                      { type: "string", enum: [CHANGES_ALL] },
                      { type: "string", format: "date-time" },
                    ],
                  },
                },
              ],
        content: {
          [EVENTS_MEDIA_TYPE]: {
            schema: {
              type: "string",
              description: `Server-sent events, in UTF-8. One with no \`event\` is one of the ${plural}: its \`data\` is that one as JSON (\`${names.recordType}\`), and its \`id\` is what to send as \`${AFTER_PARAMETER}\` to go on from there. One whose \`event\` is \`current\` comes once, when every one the list had has been sent. Lines that start with a colon are comments, sent so that the connection is seen to be alive. ${change === undefined ? `New ${plural} only: nothing says that one was changed or deleted. On one connection each is sent once,` : `Asked for with \`${CHANGES_PARAMETER}\`, and not without: one whose \`event\` is \`changed\` is one of the ${plural} that was changed, with the same \`data\` and \`id\`, as it is by then. It may be one that was not sent before, so keep them by key. Nothing says that one was deleted, or is no longer among those the caller is given. On one connection each is sent once as new, and each change of it once,`} and one that took more than ${FOLLOW.late / 1000} seconds to be stored can be missed. The connection is closed after ${FOLLOW.life / 60_000} minutes at the most. The filters apply, and ${UNFOLLOWED_PARAMETERS.map((name) => `\`${name}\``).join(", ")} are refused.`,
            },
          },
        },
        refusals: {
          ...(guard === undefined
            ? {}
            : {
                "429": {
                  ...problem(
                    `Asked to follow the list, and the caller follows it ${FOLLOW.each} times already.`,
                    "too_many",
                  ),
                  ...later,
                },
              }),
          "503": {
            ...problem(
              "Asked to follow the list, and there is no room for another who does.",
              "busy",
            ),
            ...later,
          },
        },
      }
    : { answer: "", after: "", parameters: [], content: {}, refusals: {} };
};

/**
 * What a list is asked with, as OpenAPI describes a query's parameters: how
 * many, from where, in which order, and each thing it is narrowed by, with
 * the schema of its value and a sentence on how it is read.
 *
 * A function of its own because a second surface asks the same list the same
 * things: a tool for an agent takes these as its arguments (`emitTools`), and
 * reads their names, schemas and sentences from here, so the two cannot say
 * different things of one list. `followedAfter` is what the description of
 * `after` says besides where the list can be followed, which is of the routes
 * alone: a surface that follows nothing leaves it out.
 */
export const listParameters = (
  resource: Resource,
  followedAfter = "",
): readonly Readonly<{ name: string; in: string; description: string; schema: Json }>[] => [
  {
    name: "limit",
    in: "query",
    description: "How many to return. Out of range, it is brought back into range.",
    schema: { type: "integer", minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT },
  },
  {
    name: "offset",
    in: "query",
    description: describesCursor(resource)
      ? `How many to skip. Not with \`${AFTER_PARAMETER}\`, which is another way to say where a page starts.`
      : `How many to skip, which is the one way to say where a page starts: \`total\` says how far the list goes. This list has no cursor (a page has no \`next\`, and \`${AFTER_PARAMETER}\` is refused), since a cursor holds the key, and the key is text with no maximum length, or one over ${CURSOR_TEXT_MAX} characters, which would make a cursor too long to send back.`,
    schema: { type: "integer", minimum: 0, default: 0 },
  },
  // Described as text and no more: what is in a cursor is the routes'
  // own business, and a client that took it apart would be relying on
  // a layout nothing promises.
  ...(describesCursor(resource)
    ? [
        {
          name: AFTER_PARAMETER,
          in: "query",
          description: `Where to read on from: the \`next\` a page of this list answered, handed back as it came. The ${pluralNoun(resource)} returned are the ones that follow that place in the order the list is in. Read this way to its end, a list shows once every one of the ${pluralNoun(resource)} that was there when the reading began and is still there. One written meanwhile may be shown or not. ${WATCH_NOTES[newRecordPlace(resource)]} A cursor is good for the order it was made under (the same \`${SORT_PARAMETER}\`, or none), and is refused with \`offset\`.${offsetOnlyNotes(resource).after}${followedAfter}`,
          schema: { type: "string" },
        },
      ]
    : []),
  // From the list the handlers look a `sort` up in, so an order offered
  // here is one the routes go by. Each name both ways, written out: a
  // client generated from this document then has the choices as a
  // type, where a pattern would have left it a string.
  {
    name: SORT_PARAMETER,
    in: "query",
    description: `What to put the ${pluralNoun(resource)} in order of: a field's name for the smallest first, and with a \`${SORT_DESCENDING}\` before it for the largest first. Those that are equal in it come in the order of their keys, and one that holds nothing in it comes last either way. Left out, the list is in its own order.${offsetOnlyNotes(resource).sort}`,
    schema: {
      type: "string",
      enum: sortFields(resource).flatMap(({ name }) => [name, `${SORT_DESCENDING}${name}`]),
    },
  },
  // From the list the handlers read their filters from, so a parameter
  // described here is one the routes answer.
  ...filterFields(resource).map((filter) => ({
    name: filter.name,
    in: "query",
    description: `Only the ${pluralNoun(resource)} that hold exactly this value.`,
    schema: filterSchema(resource, filter),
  })),
  // And from the list they read their ranges from, the two ends of each
  // side by side. Either may be sent without the other.
  ...rangeFields(resource).flatMap(({ name, kind, from, to }) =>
    [
      { parameter: from, bound: "at least" },
      { parameter: to, bound: "at most" },
    ].map(({ parameter, bound }) => ({
      name: parameter,
      in: "query",
      description: `Only the ${pluralNoun(resource)} that hold ${bound} this in \`${name}\`, this value included. One that holds nothing there is left out.${RANGE_NOTES[kind]}`,
      schema: RANGE_SCHEMAS[kind],
    })),
  ),
  // And from the list they read what a field's text contains from, with
  // the rule in a sentence: a client cannot guess which letters fold.
  ...containsFields(resource).map(({ name, parameter }) => ({
    name: parameter,
    in: "query",
    description: `Only the ${pluralNoun(resource)} whose \`${name}\` contains this text, anywhere in it. The letters A to Z match in either case, and nothing else is folded or normalised (an accented letter does not match its capital), and no character is a pattern. One that holds nothing there is left out, and empty text matches every one that holds some.`,
    schema: { type: "string", maxLength: CONTAINS_MAX },
  })),
];

/** One operation as OpenAPI describes it. The statuses are the ones its handler answers with. */
const operation = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  described: Described,
): Readonly<Record<Operation, PathItem>> => {
  const noun = nounOf(resource);
  const tags = [resource.slug];
  const followed = followedNotes(resource, names, guard);
  const { files } = described;
  // A create takes a file wherever the server has files at all and the resource
  // takes one (`takesCsv`).
  const filed = files && takesCsv(resource);
  const unsent = filed ? " Not sent for a file." : "";

  return {
    list: {
      operationId: `list${resource.plural}`,
      summary: `List ${pluralNoun(resource)}`,
      tags,
      parameters: [...listParameters(resource, followed.after), ...followed.parameters],
      ...secured(guard, "list"),
      responses: {
        // Two representations of one list, chosen by `Accept`: the page, and the
        // same records as a file. The file's headers are described with it,
        // since the total is in one of them and nowhere in the file.
        "200": {
          description: !files
            ? `A page of ${pluralNoun(resource)}.${followed.answer}`
            : `A page of ${pluralNoun(resource)}, or, where \`Accept\` names \`${CSV_MEDIA_TYPE}\`, the same list as CSV: up to ${CSV_LIMIT} of them, and that many where \`limit\` is not given. The file starts with a byte order mark and a row of the fields' names, and its rows end with CR LF. Text that would start a formula in a spreadsheet (\`=\`, \`+\`, \`-\`, \`@\`, a tab or a carriage return) has a \`'\` put before it.${followed.answer}`,
          ...(!files
            ? {}
            : {
                headers: {
                  "X-Total-Count": {
                    description: `How many ${pluralNoun(resource)} the list has as it was narrowed. Sent with CSV.`,
                    schema: { type: "integer", minimum: 0 },
                  },
                  Vary: {
                    description: "`Accept`: the answer depends on it.",
                    schema: { type: "string" },
                  },
                },
              }),
          content: {
            "application/json": { schema: ref(names.pageType) },
            ...(files ? { [CSV_MEDIA_TYPE]: { schema: { type: "string" } } } : {}),
            ...followed.content,
          },
        },
        ...refusals(resource, guard, "list"),
        "422": unreadable(names),
        ...followed.refusals,
      },
    },
    read: {
      operationId: `read${resource.name}`,
      summary: `Read one ${noun}`,
      tags,
      ...secured(guard, "read"),
      responses: {
        "200": versioned(`The ${noun}.`, names),
        ...refusals(resource, guard, "read"),
        "404": notFound(resource, guard),
      },
    },
    create: {
      operationId: `create${resource.name}`,
      summary: `Create ${article(noun)} ${noun}${filed ? ", or take in a file of them" : ""}`,
      tags,
      requestBody: createBody(resource, names, filed),
      ...secured(guard, "create"),
      responses: {
        ...refusals(resource, guard, "create"),
        "201": {
          description: `The ${noun}, as stored${filed ? "; or, for a file, how many were stored, with no Location and no ETag" : ""}.`,
          headers: {
            Location: {
              description: `Where it now lives.${unsent}`,
              schema: { type: "string" },
            },
            ETag: {
              description: `The record's version: a tag that is the same exactly when the record is. Send it back as If-Match to write over this record and no other.${unsent}`,
              schema: { type: "string" },
            },
          },
          content: {
            "application/json": {
              schema: !filed
                ? ref(names.recordType)
                : {
                    oneOf: [
                      ref(names.recordType),
                      {
                        type: "object",
                        properties: { created: { type: "integer", minimum: 0 } },
                        required: ["created"],
                      },
                    ],
                  },
            },
          },
        },
        "400": !filed
          ? malformed
          : body(
              "The body was not JSON; or the file was not CSV, or not UTF-8, from `row` on. Nothing was stored.",
              {
                type: "object",
                properties: {
                  error: { const: "malformed" },
                  row: {
                    type: "integer",
                    minimum: 1,
                    description: "For a file: the row where it stopped being one.",
                  },
                },
                required: ["error"],
              },
            ),
        ...(canConflict(resource)
          ? {
              "409": problem(
                `${capitalized(article(noun))} ${noun} with that key already exists.`,
                "conflict",
              ),
            }
          : {}),
        "413": !filed
          ? tooLarge
          : problem(
              `The body was over ${MAX_BODY_BYTES} bytes, or the file over ${MAX_CSV_BYTES}, and was not read.`,
              "too_large",
            ),
        "415": unsupported(filed),
        "422": !filed
          ? invalid(names)
          : body(
              `The body was rejected, and each issue names the value at fault by its dotted path. Or the file was: nothing in it was stored, each issue says the row it is on, and there are at most ${CSV_ISSUES_SHOWN} of them, with how many in all in \`total\`.`,
              {
                oneOf: [
                  {
                    type: "object",
                    properties: {
                      error: { const: "invalid" },
                      issues: { type: "array", items: ref(names.issueType) },
                    },
                    required: ["error", "issues"],
                  },
                  {
                    type: "object",
                    properties: {
                      error: { const: "invalid" },
                      issues: { type: "array", items: ref(names.rowIssueType) },
                      total: { type: "integer", minimum: 1 },
                    },
                    required: ["error", "issues", "total"],
                  },
                ],
              },
            ),
      },
    },
    update: {
      operationId: `replace${resource.name}`,
      summary: `Replace ${article(noun)} ${noun}`,
      description: `Replaces the whole record: a field the body leaves out is gone, not kept.${moving(resource, leftOutOfAReplace(resource))}`,
      tags,
      parameters: [IF_MATCH],
      requestBody: requestBody(names),
      ...secured(guard, "update"),
      responses: {
        "200": versioned(`The ${noun}, as stored.`, names),
        "400": malformed,
        ...refusals(resource, guard, "update"),
        "404": notFound(resource, guard),
        ...unmoved(resource, described),
        "412": changed(resource),
        "413": tooLarge,
        "415": unsupported(false),
        "422": invalid(names),
      },
    },
    delete: {
      operationId: `delete${resource.name}`,
      summary: `Delete ${article(noun)} ${noun}`,
      tags,
      parameters: [IF_MATCH],
      ...secured(guard, "delete"),
      responses: {
        "204": { description: "Deleted." },
        ...refusals(resource, guard, "delete"),
        "404": notFound(resource, guard),
        ...unremoved(resource, described),
        "412": changed(resource),
      },
    },
  };
};

// Exhaustive on purpose: a new operation has to say which path and method it is.
const METHODS: Readonly<Record<Operation, Readonly<{ on: "collection" | "one"; method: string }>>> =
  {
    list: { on: "collection", method: "get" },
    create: { on: "collection", method: "post" },
    read: { on: "one", method: "get" },
    update: { on: "one", method: "put" },
    delete: { on: "one", method: "delete" },
  };

/**
 * What differs between the servers a description is written for, where the
 * statuses they answer with are not the same ones.
 */
export type Described = Readonly<{
  /**
   * Whether a revise can answer 409, and with it a replace or a delete that
   * is held to a version. A TypeScript repository reads, decides and writes,
   * and gives up when the record was written to each time it was about to.
   * The Rust one holds the record while it decides, so a write there waits
   * its turn and has no such answer. A status no route gives is
   * not left in a description to be handled.
   */
  reviseConflicts: boolean;
  /**
   * Whether a list is also a file of its records and a create also takes one
   * in, as CSV. The Java service has neither, and answers a list with one kind
   * of body whatever is asked for.
   */
  files: boolean;
}>;

/** What every server answered until one differed, and what a caller that says nothing gets. */
const AS_TYPESCRIPT: Described = { reviseConflicts: true, files: true };

/**
 * A revise, which is the second thing an update is: the same record, by
 * `PATCH`. It answers what a replace answers, and 409 besides where the
 * server can lose a race.
 */
const revise = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  described: Described,
): PathItem => {
  const noun = nounOf(resource);

  return {
    operationId: `revise${resource.name}`,
    summary: `Revise ${article(noun)} ${noun}`,
    description: `Replaces the fields the body names and keeps the rest. A field sent as null is blanked. Only the record's own fields are put in place: an object named in the body replaces the one held, whole. What results is validated as a whole record is.${moving(resource, "Left out of the body, it is not changed.")}`,
    tags: [resource.slug],
    parameters: [IF_MATCH],
    requestBody: {
      required: true,
      content: { "application/json": { schema: ref(names.patchType) } },
    },
    // A revise is an update, to whoever wrote the rules: one rule covers both.
    ...secured(guard, "update"),
    responses: {
      "200": versioned(`The ${noun}, as stored.`, names),
      "400": malformed,
      ...refusals(resource, guard, "update"),
      "404": notFound(resource, guard),
      ...unmoved(resource, described),
      "412": changed(resource),
      "413": tooLarge,
      "415": unsupported(false),
      "422": invalid(names),
    },
  };
};

const methodsOn = (
  resource: Resource,
  names: ServerNames,
  on: "collection" | "one",
  guard: Guard | undefined,
  described: Described,
): PathItem => {
  const operations = operation(resource, names, guard, described);

  return Object.fromEntries(
    resource.operations
      .filter((candidate) => METHODS[candidate].on === on)
      .flatMap((candidate) => [
        [METHODS[candidate].method, operations[candidate]],
        ...(candidate === "update" ? [["patch", revise(resource, names, guard, described)]] : []),
      ]),
  );
};

/**
 * The two paths of a resource, as data: the collection, and one record. A path
 * none of the resource's operations uses is `undefined`, and is left out.
 */
export const pathItems = (
  resource: Resource,
  names: ServerNames,
  guard?: Guard,
  described: Described = AS_TYPESCRIPT,
): Readonly<{ collection: PathItem | undefined; one: PathItem | undefined }> => {
  const collection = methodsOn(resource, names, "collection", guard, described);
  const one = methodsOn(resource, names, "one", guard, described);

  return {
    collection: Object.keys(collection).length === 0 ? undefined : collection,
    one:
      Object.keys(one).length === 0
        ? undefined
        : {
            parameters: [
              {
                // The name the bindings read the key by, and the one in the
                // path's own template: a parameter the template does not name
                // is not a valid description.
                name: names.keyParameter,
                in: "path",
                required: true,
                description: `The ${nounOf(resource)}'s ${resource.key.name}.`,
                schema: KEY_SCHEMAS[resource.key.type],
              },
            ],
            ...one,
          },
  };
};

/** The schemas that are the same for every resource of this shape, and so are written out. */
const fixedSchemas = (
  resource: Resource,
  names: ServerNames,
  files: boolean = AS_TYPESCRIPT.files,
): PathItem => ({
  ...(supports(resource, "list")
    ? {
        [names.pageType]: {
          type: "object",
          properties: {
            items: { type: "array", items: ref(names.recordType) },
            total: {
              type: "integer",
              minimum: 0,
              description: "How many there are in all, so a caller can page.",
            },
            ...(describesCursor(resource)
              ? {
                  next: {
                    type: "string",
                    description: `A cursor for the page after this one, to be sent back as \`${AFTER_PARAMETER}\`. There exactly when at least one more follows this page in the order the list is in.${offsetOnlyNotes(resource).next}`,
                  },
                }
              : {}),
          },
          required: ["items", "total"],
        },
      }
    : {}),
  ...(refusesRequests(resource)
    ? {
        [names.issueType]: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description:
                "The dotted path of the value at fault: `lines.0.sku`. For a list's query, the parameter's name.",
            },
            message: { type: "string" },
          },
          required: ["path", "message"],
        },
      }
    : {}),
  ...(files && takesCsv(resource) ? { [names.rowIssueType]: rowIssueSchema } : {}),
});

/** Whether any operation answers with, or lists, a record. */
const describesRecord = (resource: Resource): boolean =>
  supports(resource, "list") ||
  supports(resource, "read") ||
  supports(resource, "create") ||
  supports(resource, "update");

// On one line: the formatter then breaks an object only where it has to. Given
// an indented literal, it would keep every key on a line of its own.
const literal = (value: Json): string => jsonText(value);

/** An object literal's entries, without its braces, to sit beside computed entries. */
const entriesOf = (value: PathItem): readonly string[] =>
  Object.entries(value).map(([key, entry]) => `${tsString(key)}: ${literal(entry)},`);

/** Whether the record has a key the validator's schema does not describe. */
const addsKey = (resource: Resource): boolean => resource.key.origin === "added";

/**
 * The name the validator's own schema is published under when the record is
 * that schema and a key: `OrderWithoutKey`. See `recordSchema`.
 */
const ownSchemaName = (names: ServerNames): string => `${names.recordType}WithoutKey`;

/**
 * The names a resource's description files a schema under, in the order they
 * are filed: what `emitOpenApi` writes as the keys of `schemas`, and what
 * `describeResource` answers them as. Which there are turns on what the
 * resource does and on who mints its key.
 */
const filedNames = (resource: Resource, names: ServerNames): readonly string[] => [
  ...(describesRecord(resource)
    ? [names.recordType, ...(addsKey(resource) ? [ownSchemaName(names)] : [])]
    : []),
  ...(readsBody(resource) ? [names.inputType] : []),
  ...(supports(resource, "update") ? [names.patchType] : []),
  ...Object.keys(fixedSchemas(resource, names)),
];

/**
 * Every name a resource's description may file a schema under, for whoever
 * puts several resources' schemas into one document. There is one schema to a
 * name there, so two resources that both have one of these cannot be
 * described together: the second would replace the first with nothing said.
 * A project refuses the pair, by this list.
 *
 * The record, what a client sends, what a revise sends, a page and an issue
 * are listed whatever the resource does: which of them a description holds
 * changes with the operations, and a clash should not wait for the day one is
 * added. Then whatever else this description does file (`filedNames`): the
 * record without the key the server adds, and one thing wrong with a row of a
 * file. Those two only where they are filed, which is how the Rust output has
 * always listed them (`emitAxumResource`), so one config is refused or let
 * through alike whichever language its routes are in.
 *
 * The list used to be written out where it was read, five names long, and
 * this module went on to file a sixth and a seventh. An `Order` that takes a
 * file has an `OrderRowIssue`, which is also what a resource of that name
 * calls its record, and what an `OrderRow` calls an issue. So it is said
 * here, beside the code that files them, and from the same list of them.
 */
export const componentNames = (resource: Resource, names: ServerNames): readonly string[] => {
  const always = [
    names.recordType,
    names.inputType,
    names.patchType,
    names.pageType,
    names.issueType,
  ];

  return [...always, ...filedNames(resource, names).filter((name) => !always.includes(name))];
};

/**
 * `objectOf`, emitted into every module that describes a validator: what a
 * schema Zod wrote says of itself, with a reference to one of its own named
 * parts followed. Apart from the rest of `placing` because the module that
 * answers an agent's tools describes a validator too, as a tool's input, and
 * is written these lines and not a second way of unfolding one.
 */
export const unfolding: readonly string[] = [
  // `objectOf` follows a reference more than once because Zod can write a name
  // that leads to a name (a `z.lazy` given an id, around a schema that has
  // one), and a bounded number of times because nothing here should loop.
  "/**",
  " * What a schema says of itself, without its `$defs`: the object it describes.",
  " *",
  " * A schema that was given a name (`.meta({ id })`) is written as nothing but a",
  " * reference to that name among its own `$defs`. So the reference is followed,",
  " * and what it leads to is what the schema says. It is followed a few times at",
  " * most: a name that led back to itself would otherwise never end.",
  " */",
  "const objectOf = (",
  "schema: z.core.JSONSchema.BaseSchema,",
  "parts = schema.$defs,",
  "hops = 8,",
  "): z.core.JSONSchema.BaseSchema => {",
  "const { $ref: reference, $defs: _parts, ...said } = schema;",
  "// The name is the reference's last segment, spelled the way a JSON pointer",
  "// spells it: `~1` for a slash and `~0` for a tilde.",
  "const name = reference",
  `?.slice(reference.lastIndexOf("/") + 1)`,
  `.replace(/~1/g, "/")`,
  `.replace(/~0/g, "~");`,
  "const part = name === undefined ? undefined : parts?.[name];",
  "",
  "return part === undefined || hops === 0",
  "? said",
  ": { ...objectOf(part, parts, hops - 1), ...said };",
  "};",
  "",
];

/**
 * Placing a schema in the document, emitted into every module that describes
 * a validator.
 *
 * `placed` is a walk that knows where it is, and has to be. A reference is the
 * string under `$ref` *where a keyword can stand*. The same key is a property's
 * name under `properties` (a field called `$ref`, or `default`, or `enum`) and
 * a value's own property under `default` or `const`, and respelling either
 * would change what the schema says instead of where it lives. So the walk is
 * told which of the three it is in, and only rewrites in the first.
 *
 * It recurses, unlike the handlers' walk over a request body. That one reads
 * what a stranger sent and must not be made to overflow; this one reads a
 * schema the project's own author wrote, as deep as they wrote it.
 *
 * `described` then makes sure no component is only a reference into its own
 * `$defs`, which is what Zod writes for a schema with a name. That is valid
 * JSON Schema, and it is also where tools part ways: the OpenAPI validator the
 * golden project checks the document with replaces a reference by its target,
 * siblings and all, and then cannot find `$defs`. A description is for tools
 * to read, so it is written the way the most literal of them reads it.
 */
const placing: readonly string[] = [
  "/**",
  " * Keywords whose value is data and not a schema. A `$ref` inside one is a",
  " * property of a value (of a default, say), and is left as it was written.",
  " */",
  `const DATA_KEYWORDS: readonly string[] = ["const", "default", "enum", "example", "examples"];`,
  "",
  "/**",
  " * Keywords whose value is schemas by name. What they are keyed by is a name",
  " * and not a keyword, even a name spelled `default` or `$ref`.",
  " */",
  `const NAMING_KEYWORDS: readonly string[] = ["$defs", "dependentSchemas", "patternProperties", "properties"];`,
  "",
  "/**",
  " * A schema written to stand alone, as it has to read at `at` in a document.",
  " *",
  " * Zod addresses every reference from the root of the schema it is in: `#` for",
  " * a schema that contains itself, `#/$defs/Address` for a part it wrote once",
  " * and uses twice. In an OpenAPI document `#` is the document. Left as written,",
  " * the first would allow anything at all and the second would lead nowhere, so",
  " * each is respelled from where the schema now lives.",
  " *",
  " * Those two spellings are the only ones Zod writes, and the only ones touched.",
  " * A reference put in by hand (`.meta({ $ref })`) to somewhere else in the",
  " * document already says where it leads.",
  " */",
  "const placed = <T>(schema: T, at: string, named = false): T =>",
  "(Array.isArray(schema)",
  "? schema.map((item: unknown) => placed(item, at))",
  `: typeof schema === "object" && schema !== null`,
  "? Object.fromEntries(",
  "Object.entries(schema).map(([key, held]: [string, unknown]) => [",
  "key,",
  "named",
  "? placed(held, at)",
  `: key === "$ref" && typeof held === "string" && (held === "#" || held.startsWith("#/$defs/"))`,
  "? `${at}${held.slice(1)}`",
  ": DATA_KEYWORDS.includes(key)",
  "? held",
  ": placed(held, at, NAMING_KEYWORDS.includes(key)),",
  "]),",
  ")",
  ": schema) as T;",
  "",
  ...unfolding,
  "/**",
  " * A validator as JSON Schema, which is what OpenAPI 3.1 describes a body with,",
  " * placed under `name` among the document's schemas. A value JSON Schema has no",
  " * word for (a Date, the result of a transform) is described as anything at",
  " * all, rather than failing the whole document.",
  " *",
  " * What comes back is never a bare reference into its own `$defs`, which is how",
  " * Zod writes a schema that has a name. Much of what reads an OpenAPI document",
  " * puts what a reference leads to in the reference's place, `$defs` beside it",
  " * and all, and after that nothing can find the parts. So the schema is the",
  " * object itself, with its parts beside it.",
  " */",
  "const described = (",
  "schema: z.ZodType,",
  `io: "input" | "output",`,
  "name: string,",
  "): z.core.JSONSchema.BaseSchema => {",
  'const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: "any" });',
  "const own = placed(rest, `#/components/schemas/${name}`);",
  "",
  "return own.$defs === undefined ? objectOf(own) : { ...objectOf(own), $defs: own.$defs };",
  "};",
  "",
];

/**
 * The description of what a revise is sent, made from the description of what
 * a replace is: the same properties, none of them required, each of them also
 * null. Made when the document is asked for, as the rest is, so it follows the
 * validator and restates nothing.
 */
const revisable: readonly string[] = [
  "/**",
  " * A body's description as a revise takes it: no property has to be there, and",
  " * each may be null, which blanks it.",
  " */",
  "const revisable = ({",
  "required: _required,",
  "properties,",
  "...rest",
  "}: z.core.JSONSchema.BaseSchema): z.core.JSONSchema.BaseSchema => ({",
  "...rest,",
  "properties: Object.fromEntries(",
  "Object.entries(properties ?? {}).map(([name, property]): [string, z.core.JSONSchema._JSONSchema] => [",
  "name,",
  "// `true` is a property that may be anything, null included, and `false` one",
  "// that may be nothing: neither has anything to add null to.",
  `typeof property === "boolean" ? property : { anyOf: [property, { type: "null" }] },`,
  "]),",
  "),",
  "});",
  "",
];

/**
 * The record's schema, and beside it the validator's own when the two differ.
 *
 * A key the server added is not in the validator, so it is added to what the
 * validator describes. It is merged into the object rather than joined on
 * with `allOf`: the validator's schema allows no properties but its own, and
 * an `allOf` beside that can never be satisfied.
 *
 * The validator's schema is then published too, under a name of its own, and
 * every reference in the record leads into it. That is what the references
 * mean. A tree's children are what the validator accepts, which is a record
 * without a key; pointed at the record instead, the document would demand a
 * key of every nested child, and the server never adds one there.
 */
const recordSchema = (input: ServerKitInput, names: ServerNames): readonly string[] =>
  addsKey(input.resource)
    ? [
        `${tsString(names.recordType)}: {`,
        "...record,",
        "// The key is the server's, added to what the schema describes.",
        `properties: { ${keyText(input.resource.key.name)}: ${literal(KEY_SCHEMAS[input.resource.key.type])}, ...record.properties },`,
        `required: [${tsString(input.resource.key.name)}, ...(record.required ?? [])],`,
        "},",
        `${tsString(ownSchemaName(names))}: own,`,
      ]
    : [
        `${tsString(names.recordType)}: described(${input.schemaExport}, "output", ${tsString(names.recordType)}),`,
      ];

/** A body's description as a revise takes it. What the emitted `revisable` does, done here. */
const revisableSchema = ({ required: _required, properties, ...rest }: SaidSchema): SaidSchema => ({
  ...rest,
  properties: Object.fromEntries(
    Object.entries(properties ?? {}).map(([name, property]) => [
      name,
      // `true` is a property that may be anything, null included, and `false`
      // one that may be nothing: neither has anything to add null to.
      typeof property === "boolean" ? property : { anyOf: [property, { type: "null" }] },
    ]),
  ),
});

/** A resource's part of a description, as data. */
export type DescribedPart = Readonly<{
  tag: Readonly<{ name: string; description?: string }>;
  /** The two paths' items. One that no operation uses is left out. */
  collection?: PathItem;
  one?: PathItem;
  /** The route parameter the second path reads a key from: `{orderKey}`. */
  keyParameter: string;
  /** For the document's `components.schemas`. */
  schemas: Readonly<Record<string, unknown>>;
}>;

/**
 * A resource's part of an OpenAPI 3.1 document, worked out here and not by
 * the server when it is asked: for a target that has no validators to ask.
 *
 * It is what the module `emitOpenApi` writes returns when it is called, for
 * a resource whose schema is generated from a document, and it is made the
 * same way, half for half. The routes come from the same `pathItems`. The
 * schemas come from the same question put to the same validators
 * (`z.toJSONSchema`): `@formationjs/schema-zod` builds the validator a
 * TypeScript resource would have been given, and the input a model module
 * would have derived from it, and asks. So this restates nothing of what Zod
 * prints, and the two descriptions differ only where `described` says the
 * servers do.
 *
 * What the written module does besides, this has no need to: it respells a
 * reference a schema makes into itself, and unfolds one that was given a
 * name. Both come of something an author wrote (a schema that contains
 * itself, `.meta({ id })`). A validator built from the IR is a tree with no
 * names in it, and Zod writes one out whole.
 *
 * Not for an authored schema, which is code this cannot build: there is
 * nothing here to ask. A target that takes one has validators of its own.
 */
export const describeResource = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  described: Described,
): DescribedPart => {
  const paths = pathItems(resource, names, guard, described);
  const { record, input } = saidOfFields(resource.fields, {
    omitted: resource.managed.map((entry) => entry.name),
    // The fields the model module gives a default, by its own test of which.
    defaults: defaulted(resource).map(
      (field) => [field.path[field.path.length - 1] ?? "", field.defaultValue] as const,
    ),
  });

  return {
    tag: {
      name: resource.slug,
      ...(resource.description === undefined ? {} : { description: resource.description }),
    },
    ...(paths.collection === undefined ? {} : { collection: paths.collection }),
    ...(paths.one === undefined ? {} : { one: paths.one }),
    keyParameter: names.keyParameter,
    schemas: {
      ...(!describesRecord(resource)
        ? {}
        : addsKey(resource)
          ? {
              // The key is the server's, added to what the schema describes,
              // and the schema's own is published beside it: see `recordSchema`.
              [names.recordType]: {
                ...record,
                properties: {
                  [resource.key.name]: KEY_SCHEMAS[resource.key.type],
                  ...record.properties,
                },
                required: [resource.key.name, ...(record.required ?? [])],
              },
              [ownSchemaName(names)]: record,
            }
          : { [names.recordType]: record }),
      ...(readsBody(resource) ? { [names.inputType]: input } : {}),
      ...(supports(resource, "update") ? { [names.patchType]: revisableSchema(input) } : {}),
      ...fixedSchemas(resource, names, described.files),
    },
  };
};

export const emitOpenApi = (input: ServerKitInput, names: ServerNames, guard?: Guard): string => {
  const { resource } = input;
  const paths = pathItems(resource, names, guard);
  const withRecord = describesRecord(resource);
  const noun = nounOf(resource);

  return [
    // The one thing zod is imported for is describing a validator.
    ...(withRecord || readsBody(resource) ? [`import { z } from "zod";`, ""] : []),
    ...(readsBody(resource) ? [`import { ${names.inputSchema} } from "./${MODEL_MODULE}";`] : []),
    ...(withRecord ? [`import { ${input.schemaExport} } from "./${input.schemaModule}";`] : []),
    "",
    ...(withRecord || readsBody(resource) ? placing : []),
    ...(supports(resource, "update") ? revisable : []),
    "/**",
    ` * The ${noun} routes as their part of an OpenAPI 3.1 document: the paths, and`,
    " * the schemas the paths refer to (for the document's `components.schemas`).",
    " *",
    " * The schemas are worked out from the validators the routes themselves run,",
    " * each time this is called, so they cannot fall behind those validators. They",
    " * say what JSON Schema has words for. A rule it has none for (a refinement, a",
    " * transform) is enforced by the server all the same and is absent here, so a",
    " * body this document allows can still be answered with a 422.",
    " *",
    " * `mount` is the path the routes are mounted under.",
    " */",
    `export const ${names.openApiFactory} = (mount = ${tsString(`/${resource.slug}`)}) => {`,
    ...(withRecord && addsKey(resource)
      ? [
          `// What the validator describes is ${article(noun)} ${noun} without its key, which is the`,
          "// server's to add. It is in the document under a name of its own, because that",
          "// is what a reference inside it means: a schema that contains itself contains",
          "// what the validator accepts, and nothing nested in a record is given a key.",
          `const own = described(${input.schemaExport}, "output", ${tsString(ownSchemaName(names))});`,
          "// The record is that object with the key added. Its references lead into",
          "// `own`, where the parts they name are, so the parts are not repeated here.",
          "const record = objectOf(own);",
          "",
        ]
      : []),
    "return {",
    `tag: ${literal({
      name: resource.slug,
      ...(resource.description === undefined ? {} : { description: resource.description }),
    })},`,
    "paths: {",
    ...(paths.collection === undefined ? [] : [`[mount]: ${literal(paths.collection)},`]),
    ...(paths.one === undefined
      ? []
      : [`[\`\${mount}/{${names.keyParameter}}\`]: ${literal(paths.one)},`]),
    "},",
    "schemas: {",
    ...(withRecord ? recordSchema(input, names) : []),
    ...(readsBody(resource)
      ? [
          `${tsString(names.inputType)}: described(${names.inputSchema}, "input", ${tsString(names.inputType)}),`,
        ]
      : []),
    ...(supports(resource, "update")
      ? [
          `${tsString(names.patchType)}: revisable(described(${names.inputSchema}, "input", ${tsString(names.patchType)})),`,
        ]
      : []),
    ...entriesOf(fixedSchemas(resource, names)),
    "},",
    "};",
    "};",
    "",
  ].join("\n");
};
