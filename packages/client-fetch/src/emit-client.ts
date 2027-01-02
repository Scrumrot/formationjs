import type { KeyType, NewRecordPlace, Operation, Resource } from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  CHANGES_PARAMETER,
  SORT_DESCENDING,
  SORT_PARAMETER,
  narrowsList,
  cursorOrders,
  newRecordPlace,
  supports,
} from "@formationjs/resource";
import type {
  ClientAdapter,
  ClientAdapterInput,
  ClientAdapterOutput,
  ServerBinding,
} from "@formationjs/server-kit";
import {
  CSV_LIMIT,
  CSV_MEDIA_TYPE,
  MAX_CSV_BYTES,
  inComment,
  namesCaller,
  nounOf,
  takesCsv,
  tells,
} from "@formationjs/server-kit";
import { tsString, article } from "@formationjs/core";

import {
  CHANGES_ASKED,
  followMember,
  followMethod,
  followOption,
  followReaders,
  followTypes,
  followsChanges,
  followsList,
} from "./follow.js";
import {
  followOnMember,
  followOnMethod,
  followOnReaders,
  followOnTypes,
  followsOn,
} from "./follow-on.js";
import { countsItself, remoteMethods, remoteReaders } from "./remote.js";

/**
 * A typed caller for a resource's routes, on `fetch`.
 *
 * The client is the routes read from the other side. It imports only *types*
 * from the modules beside it (the record and key from the model, the page from
 * the repository, an issue from the routes), so a bundler takes nothing of the
 * server into a browser build, and the two sides cannot disagree about a
 * shape: they are read off the same declarations.
 *
 * Read off them, and not the same, in one respect. A reply has been through
 * JSON, and the server's record type is what its validator holds in process,
 * which JSON does not always carry: a `Date` arrives as text. So every reply
 * that holds a record, a page of them included, is typed through `OnTheWire`, which
 * says what arrived. Handing a caller the server's own type would let
 * `record.createdAt.getTime()` compile and then throw.
 *
 * Every call resolves to a value and never rejects. The answers a route is
 * designed to give (`not_found`, `invalid`, `too_large`, `conflict`, and
 * `unauthenticated` and `forbidden` where the route asks who is calling) are
 * kinds of reply, and so are the two things no route chose: the network failing
 * (`unreachable`) and an answer the routes do not give (`unexpected`: a proxy's
 * 502, a login page). A caller switches on `kind` and the compiler checks that
 * every case is handled, which a thrown error would not let it do.
 *
 * Two things make that promise more than a comment, and both were missing.
 *
 * "Never rejects" has to cover everything a method does before an answer
 * arrives, not only the network. The caller's own `headers` function can throw
 * (no token yet), a body can hold what JSON cannot write, a key can be text no
 * URL carries, and a `fetch` can throw where it should reject. So the request
 * is built and sent inside one `try`, address included, and each of those is
 * `unreachable`: the request never arrived.
 *
 * One kind of key is answered without a request at all. The empty text, `.`
 * and `..` cannot be the last segment of an address: the first is the
 * collection's own address, and every URL parser resolves the other two away,
 * percent-encoded or not. A request for a record under one of them was sent
 * all the same, and arrived somewhere else. `read(".")` asked for the list,
 * which Express served, and the page came back typed as a record that had been
 * found; `remove("..")` sent its DELETE to the path above the routes' own.
 * The routes never store a record under such a key (a create that names one is
 * refused, and no uuid is one), so `not_found` is the true answer, and it is
 * given before anything is built or sent.
 *
 * And a reply has to be what its type says. The types come from the server,
 * but the bytes come from whatever answered, which is not always these routes:
 * a gateway answers 422 too, and a `200` can carry `null`. A reply is therefore
 * looked at before it is typed, as far as that can be done without the
 * validator, which stays on the server. A record must be an object, a page a
 * list of them with a count, a 422 these routes' own shape. Anything else is
 * `unexpected`, which is exactly what it is.
 */

/** The module this emitter writes, relative to the resource's folder, without extension. */
export const CLIENT_MODULE = "client";

type ClientNames = Readonly<{
  factory: string;
  clientType: string;
  optionsType: string;
  bodyType: string;
  /** What a revise sends, and what it is answered; only declared with an update. */
  changesType: string;
  reviseReply: string;
  /** A record as a reply carries it; only declared when some reply carries one. */
  wireType: string;
  failureType: string;
  replies: Readonly<Record<Operation, string>>;
  /** What `listCsv` is answered; only declared beside a list of formation's own. */
  csvReply: string;
  /** What `createFromCsv` is answered; only declared beside a create of formation's own. */
  importReply: string;
  /** What `follow` tells and is answered; only declared beside a list that is followed. */
  followEvent: string;
  followReply: string;
  /** The same of `followOn`. */
  followOnEvent: string;
  followOnReply: string;
}>;

const clientNames = (resource: Resource): ClientNames => {
  const name = resource.name;

  return {
    factory: `create${name}Client`,
    clientType: `${name}Client`,
    optionsType: `${name}ClientOptions`,
    bodyType: `${name}Body`,
    // The name the description gives the same body (`serverNames.patchType`).
    changesType: `${name}Patch`,
    reviseReply: `${name}ReviseReply`,
    wireType: `${name}Wire`,
    failureType: `${name}Failure`,
    replies: {
      list: `${name}ListReply`,
      read: `${name}ReadReply`,
      create: `${name}CreateReply`,
      update: `${name}UpdateReply`,
      delete: `${name}RemoveReply`,
    },
    csvReply: `${name}ListCsvReply`,
    importReply: `${name}ImportReply`,
    // Not `…Event`: `MessageEvent` is the platform's.
    followEvent: `${name}FollowEvent`,
    followReply: `${name}FollowReply`,
    followOnEvent: `${name}FollowOnEvent`,
    followOnReply: `${name}FollowOnReply`,
  };
};

const writes = (resource: Resource): boolean =>
  supports(resource, "create") || supports(resource, "update");

const addressesOne = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update") || supports(resource, "delete");

// Exhaustive on purpose: a new kind of key has to say here whether a value of
// it can be written as text a URL rewrites, or fail to compile. A uuid is text
// to the compiler, so a caller can pass anything. A whole number cannot be
// such text: no number is written as nothing, or as dots alone.
const KEY_IS_TEXT: Readonly<Record<KeyType, boolean>> = {
  string: true,
  uuid: true,
  integer: false,
};

/**
 * Whether the client looks at a key before asking for its record: where some
 * method addresses one record, and the key is text. The check is not emitted
 * otherwise, because where nothing calls it, it is an unused declaration, and
 * against a number it is a comparison that does not compile.
 */
const guardsKey = (resource: Resource): boolean =>
  addressesOne(resource) && KEY_IS_TEXT[resource.key.type];

/**
 * What a method that addresses one record does first, where the key is
 * guarded: nothing is built and nothing is sent for a key no address ends in.
 * `not_found` and not `unreachable`, because it is what the routes would say
 * of such a key could they be asked, and they say it before they look at a
 * body, so a replace is answered the same way.
 */
const keyGuard = (resource: Resource): readonly string[] =>
  guardsKey(resource) ? [`if (unaddressable(id)) return { kind: "not_found" };`, ""] : [];

/** Whether any method asks the collection's own address: a list, and a create. */
const asksCollection = (resource: Resource): boolean =>
  supports(resource, "list") || supports(resource, "create");

/**
 * Whether a list can be narrowed, and so can be told a value is not one its
 * field holds. By a value a field holds, by a range of one or by text one
 * contains: all are members of the one filter type the repository module
 * declares, an end of a range and a `.contains` under its parameter's own name
 * (`"total.from"`, `"name.contains"`). So the list writes every member into the
 * query under its own name, and has no rule of its own for which is which.
 */
const narrows = ({ resource, routes }: ClientAdapterInput): boolean =>
  // Somebody else's list has parameters of its own, and which of them compares
  // which field, and how, a document does not say.
  routes === undefined && narrowsList(resource);

/** Whether any reply can carry issues: a body the routes rejected, or a filter. */
const carriesIssues = (input: ClientAdapterInput): boolean =>
  writes(input.resource) || narrows(input) || followsList(input);

/**
 * Whether a list takes an order, and an update has a `revise` beside it: both
 * are formation's own, and nothing an API that is not its has to offer.
 */
const isOurs = ({ routes }: ClientAdapterInput): boolean => routes === undefined;

/**
 * Whether a remove can be told the record is still pointed at: formation's
 * own routes, of a resource something points at. An API that is not its has
 * its own word for that, if it has one.
 */
const tellsReferrer = (input: ClientAdapterInput): boolean =>
  isOurs(input) && supports(input.resource, "delete") && input.resource.referencedBy.length > 0;

/**
 * The moves a write can be told it is not one of: formation's own routes, of
 * a resource that has a field with moves and can be updated. An API that is
 * not its has its own word for that, if it has one.
 */
const movesTold = (input: ClientAdapterInput): Resource["moves"] =>
  isOurs(input) && supports(input.resource, "update") ? input.resource.moves : undefined;

/** The words of a state, as a TypeScript type: each as text. */
const wordsType = (moves: NonNullable<Resource["moves"]>): string =>
  moves.words.map((word) => tsString(word)).join(" | ");

/**
 * What a write that is no move is told, as a type: the field, the word the
 * record holds, and the words that may follow it. `from` is any text, since a
 * record may hold a word the schema does not know.
 */
const notAMoveType = (moves: NonNullable<Resource["moves"]>): string =>
  `Readonly<{ kind: "not_a_move"; field: ${tsString(moves.field)}; from: string; moves: readonly (${wordsType(moves)})[] }>`;

/** What can point at a record, as the type of what a refused remove says does. */
const referrerType = (resource: Resource): string =>
  resource.referencedBy
    .map(
      (referrer) =>
        `Readonly<{ resource: ${tsString(referrer.from.name)}; field: ${tsString(referrer.field)} }>`,
    )
    .join(" | ");

/**
 * Whether the client can ask for the list as CSV: a list of formation's own
 * routes, which answer one where `Accept` asks. An API that is not its says
 * nothing of CSV.
 */
const exportsCsv = (input: ClientAdapterInput): boolean =>
  supports(input.resource, "list") && isOurs(input);

/**
 * Whether a create can be sent a file of records: formation's own routes take
 * one wherever `takesCsv` says so. An API that is not its has said nothing of it.
 */
const importsCsv = (input: ClientAdapterInput): boolean =>
  takesCsv(input.resource) && isOurs(input);

/**
 * Whether any reply carries a record or a page of them, and so whether the
 * record's wire type is needed: every operation but delete has one that does.
 *
 * Not whether `decode` is written, which this once also decided. A remove
 * that can be told what points at the record reads a body too, so a resource
 * that only deletes and is pointed at had a reader with no decoder under it.
 * What is written of the readers is decided by what calls them (`reached`).
 */
const decodes = (resource: Resource): boolean =>
  resource.operations.some((operation) => operation !== "delete");

/**
 * The record as it travels, and the mapping that says so.
 *
 * A mapped type and not a list of the schema's date fields: the type is right
 * for a date nested in a list or an object, and for one a transform produces,
 * neither of which the generator can see from here. It is homomorphic, so
 * `readonly` and `?` are kept as the server declared them, and arrays and
 * tuples stay arrays and tuples.
 *
 * Primitives are answered first, before `object` is asked about, because a
 * branded string (`string & { ... }`) also extends `object`, and mapping over
 * it would turn it into a bag of string methods.
 *
 * The mapping is `OnTheWire` and not the shorter `Wire`, because it is declared
 * beside the record type this module imports, and a record can be called
 * `Wire` (a wire transfer). No resource is named `OnTheWire`.
 */
const wireTypes = (names: ClientNames, record: string, noun: string): readonly string[] => [
  "/**",
  " * A value as it reaches a caller: written out as JSON by the server and read",
  " * back here. JSON has no word for a `Date`, so one arrives as the ISO text it",
  " * was written as, and is typed as that text however deep in the value it is.",
  " * Everything else arrives as it was held.",
  " */",
  "type OnTheWire<T> = T extends string | number | boolean | bigint | symbol | null | undefined",
  "  ? T",
  "  : T extends Date",
  "    ? string",
  "    : T extends object",
  "      ? { [Key in keyof T]: OnTheWire<T[Key]> }",
  "      : T;",
  "",
  "/**",
  ` * How a reply carries ${article(noun)} ${noun}. Where the server holds a \`Date\`, this holds`,
  " * its ISO text: `new Date(text)` gives the same instant back.",
  " */",
  `export type ${names.wireType} = OnTheWire<${record}>;`,
  "",
];

/** The names `follow` is written with, out of the client's. */
const followNames = (names: ClientNames) => ({
  eventType: names.followEvent,
  replyType: names.followReply,
  wireType: names.wireType,
  failureType: names.failureType,
  optionsType: names.optionsType,
});

/** And those `followOn` is. */
const followOnNames = (names: ClientNames, server: ServerBinding) => ({
  ...followNames(names),
  clientType: names.clientType,
  factory: names.factory,
  filterType: server.names.filterType,
  onEventType: names.followOnEvent,
  onReplyType: names.followOnReply,
});

/** One way a method can answer: the word a caller switches on, and its type as it is written out. */
type Reply = Readonly<{ kind: string; type: string }>;

/** A reply that is its `kind` and nothing more. */
const bare = (kind: string): Reply => ({ kind, type: `Readonly<{ kind: "${kind}" }>` });

/** What a method was called for, and every other answer its route can choose. */
type Replies = Readonly<{ done: Reply; others: readonly Reply[] }>;

/** What a request to follow is refused with: what a list is, and that what it asked cannot be read. */
const followRefusals = (server: ServerBinding): readonly Reply[] => [
  ...refusals(server, "list"),
  // Whether or not the list is narrowed: `after` can be no place of it.
  issuesReply(server),
];

/** The reply that carries what is wrong with what was sent. */
const issuesReply = (server: ServerBinding): Reply => ({
  kind: "invalid",
  type: `Readonly<{ kind: "invalid"; issues: readonly ${server.names.issueType}[] }>`,
});

/**
 * Each method's answers, as data. The reply types are written from this, and
 * so is what the adapter tells a generated page it has to be ready for, which
 * is why it is one list and not two: a page that had a sentence for every
 * reply but one would be the bug.
 *
 * `update` is two methods, so there is one more entry here than there are
 * operations.
 */
const repliesOf = (
  input: ClientAdapterInput,
  names: ClientNames,
): Readonly<Record<Operation | "revise" | "import", Replies>> => {
  const { resource, server } = input;
  const refused = (operation: Operation): readonly Reply[] =>
    isOurs(input) ? refusals(server, operation) : REFUSALS.role;
  const record = names.wireType;
  const invalid = issuesReply(server);
  // Only a method that sends a body can be told it sent too much of one.
  const tooLarge = bare("too_large");
  // With the record, its version where the answer said it: what to hand back to
  // a write that is to go over this record and no other. Left out where the
  // answer had none, which is an API that does not say, or one behind something
  // that takes the header away.
  // Only of formation's own routes: an API that is not its has said nothing of
  // versions, and a reply does not offer what nothing would ever fill in.
  const holding = (kind: string): Reply => ({
    kind,
    type: `Readonly<{ kind: "${kind}"; record: ${record}${isOurs(input) ? "; version?: string" : ""} }>`,
  });
  // What a write that was held to a version can be told: the record is not the
  // one that was read, or it was written to every time this was about to write.
  const held = isOurs(input) ? [bare("conflict"), bare("changed")] : [];
  const moves = movesTold(input);
  // A write that would move the record's state where it may not go. With the
  // words that may follow the one held, written out here as what points at a
  // record is: this is all of the type there is.
  const unmoved: readonly Reply[] =
    moves === undefined ? [] : [{ kind: "not_a_move", type: notAMoveType(moves) }];

  return {
    list: {
      done: {
        kind: "ok",
        type: `Readonly<{ kind: "ok"; page: OnTheWire<${server.names.pageType}> }>`,
      },
      others: [
        ...refused("list"),
        // Only a list that can be narrowed can be told that what it was narrowed
        // to is not a value: this client sends no parameter the routes lack.
        ...(narrows(input) ? [invalid] : []),
      ],
    },
    read: {
      done: holding("found"),
      others: [...refused("read"), bare("not_found")],
    },
    create: {
      done: holding("created"),
      others: [
        ...refused("create"),
        invalid,
        tooLarge,
        // Only a key the client mints can already be taken, unless the API has
        // rules of its own about what is.
        ...(resource.key.mintedBy === "client" || !isOurs(input) ? [bare("conflict")] : []),
      ],
    },
    update: {
      done: holding("replaced"),
      others: [
        ...refused("update"),
        invalid,
        tooLarge,
        bare("not_found"),
        ...unmoved,
        // An API with rules of its own can refuse a replace by them.
        ...(isOurs(input) ? held : [bare("conflict")]),
      ],
    },
    // A file of records: how many were stored, or why none was. Not a 409: a
    // key that is taken is an issue of its row, as every refusal of a row is.
    import: {
      done: { kind: "ok", type: `Readonly<{ kind: "ok"; created: number }>` },
      others: [
        ...refused("create"),
        {
          kind: "invalid",
          type: `Readonly<{ kind: "invalid"; issues: readonly ${server.names.rowIssueType}[]; total: number }>`,
        },
        // The file was not CSV, or not UTF-8, from this row on.
        { kind: "malformed", type: `Readonly<{ kind: "malformed"; row: number }>` },
        tooLarge,
      ],
    },
    revise: {
      done: holding("revised"),
      others: [
        ...refused("update"),
        invalid,
        tooLarge,
        bare("not_found"),
        ...unmoved,
        // The record was written to every time the routes were about to write:
        // nothing was written, and the same call can be made again.
        ...held,
      ],
    },
    delete: {
      done: bare("removed"),
      others: [
        ...refused("delete"),
        bare("not_found"),
        // Another record still holds its key. With what points at it, written
        // out here and not taken from the server's module: the routes may be
        // in another language, and this is all of the type there is.
        ...(tellsReferrer(input)
          ? [
              {
                kind: "referenced",
                type: `Readonly<{ kind: "referenced"; by: ${referrerType(resource)} }>`,
              },
            ]
          : []),
        ...held,
      ],
    },
  };
};

const replyTypes = (
  input: ClientAdapterInput,
  names: ClientNames,
): Readonly<Record<Operation, readonly string[]>> => {
  const replies = repliesOf(input, names);
  const union = (name: string, { done, others }: Replies): readonly string[] => [
    `export type ${name} =`,
    ...[...[done, ...others].map((reply) => reply.type), names.failureType].map(
      (kind) => `  | ${kind}`,
    ),
    ";",
    "",
  ];

  return {
    list: [
      ...union(names.replies.list, replies.list),
      ...(exportsCsv(input)
        ? union(names.csvReply, {
            // The file as it came, the byte order mark it starts with kept, so that
            // what is saved of it is what was sent; how many records it holds; and
            // how many the list has as it was narrowed, which may be more.
            done: {
              kind: "ok",
              type: `Readonly<{ kind: "ok"; csv: string; rows: number; total: number }>`,
            },
            others: replies.list.others,
          })
        : []),
      ...(followsList(input)
        ? followTypes(
            followNames(names),
            followRefusals(input.server).map((reply) => reply.type),
            followsChanges(input),
          )
        : []),
      ...(followsOn(input)
        ? followOnTypes(
            followOnNames(names, input.server),
            followRefusals(input.server).map((reply) => reply.type),
            followsChanges(input),
          )
        : []),
    ],
    read: union(names.replies.read, replies.read),
    create: [
      ...union(names.replies.create, replies.create),
      ...(importsCsv(input) ? union(names.importReply, replies.import) : []),
    ],
    update: [
      ...union(names.replies.update, replies.update),
      ...(isOurs(input) ? union(names.reviseReply, replies.revise) : []),
    ],
    delete: union(names.replies.delete, replies.delete),
  };
};

/**
 * What a list is asked for with: a page's bounds, and what narrows and orders
 * it where the routes do. Spelt out, and not read off the client's own type
 * (`Parameters<...>`), which would be one more global a resource could not be
 * named for.
 *
 * `after` is a cursor, and only formation's own routes give one or read one:
 * an API that is not theirs pages however its description says, and is asked
 * by `offset`.
 *
 * Which orders have a cursor is the model's to say (`cursorOrders`), and
 * the type says it after it. Where only some have one, `after` goes with no
 * `sort` or with one of the sorts that have a cursor, and a query in any
 * other order has none. The routes refuse the rest with a 422, and a call
 * that cannot succeed is better not compiled. It is two shapes and not one
 * for that reason only, and a query with no `after` in it is the second,
 * with any `sort` at all, as it always was. Where no order has one, there
 * is no `after` to give.
 *
 * The sorts that have a cursor are written out, each by name, and not taken
 * from the sort's own type with `Exclude`: that is one more global a resource
 * could not be named for.
 */
const listQuery = (input: ClientAdapterInput): string => {
  const filter = narrows(input) ? `; filter?: ${input.server.names.filterType}` : "";
  const sort = input.server.names.sortType;

  if (!isOurs(input)) return `Readonly<{ limit?: number; offset?: number${filter} }>`;

  const orders = cursorOrders(input.resource);

  // No `default` arm: a new case of which orders have a cursor has to say
  // what a list is asked with.
  switch (orders.kind) {
    case "every":
      return `Readonly<{ limit?: number; offset?: number; after?: string${filter}; sort?: ${sort} }>`;
    case "some":
      return `Readonly<{ limit?: number; offset?: number${filter} }> & (Readonly<{ after?: string; sort?: ${
        // A sort by the key always has a cursor here, so `byCursor` is empty
        // only where no sort is by the key. That is where the key's name gives
        // way to a shorter one (`-x` beside `x`, see `sortFields`) and every sort
        // left is by long text. `after` is then given with no sort only.
        orders.byCursor.length === 0
          ? "never"
          : `${sort} & Readonly<{ by: ${orders.byCursor.map(({ name }) => tsString(name)).join(" | ")} }>`
      } }> | Readonly<{ after?: never; sort?: ${sort} }>)`;
    case "none":
      return `Readonly<{ limit?: number; offset?: number${filter}; sort?: ${sort} }>`;
  }
};

/**
 * Whether a list of formation's own routes is read on from a cursor in any
 * order: whether a page has a `next` to read and `list` an `after` to send.
 */
const cursored = (input: ClientAdapterInput): boolean =>
  isOurs(input) && cursorOrders(input.resource).kind !== "none";

/** Whether the list is of formation's own routes and has no cursor in any order. */
const uncursored = (input: ClientAdapterInput): boolean =>
  isOurs(input) && cursorOrders(input.resource).kind === "none";

/**
 * How a list with a cursor is watched for new records, by where a new record
 * lands in the list's own order (`newRecordPlace`). Reading on from an
 * earlier `next` was once the advice for every list. It works only where
 * records are stamped with the moment they were made: with no such stamp a
 * new record is as likely before a place as after it, and a client that
 * followed the advice was never shown most of them.
 */
const WATCH_NOTES: Readonly<Record<NewRecordPlace, readonly string[]>> = {
  last: [
    "   * written meanwhile may be shown or not. With no `sort` a new record is",
    "   * usually after the place reached, so to watch the list for new records",
    "   * read on with no `sort` from an earlier `next`, and drop what was already",
    "   * seen.",
  ],
  inItsDay: [
    "   * written meanwhile may be shown or not. With no `sort` the list goes by",
    "   * the day a record was made and then by its key, so a new record is",
    "   * anywhere among those of its day: to watch the list for new records,",
    "   * read it again, and not on from a `next` that was kept.",
  ],
  anywhere: [
    "   * written meanwhile may be shown or not. With no `sort` the list is in the",
    "   * order of its keys, and a new record lands anywhere in it: to watch the",
    "   * list for new records, read it again, and not on from a `next` that was",
    "   * kept.",
  ],
};

/** What the client's own comment says of a page and of reading on from it. */
const listNote = (input: ClientAdapterInput): readonly string[] => {
  const byCursor = [
    "   * A page of the list. Its `next`, where it has one, is where the page after",
    "   * it starts: handed back as `after`, with the same `sort`, it asks for the",
    "   * records that follow. A list read that way to its end shows once every",
    "   * record that was there when the reading began and is still there. One",
    ...WATCH_NOTES[newRecordPlace(input.resource)],
    "   *",
  ];
  const together = [
    "   *",
    "   * `after` and `offset` are two ways to say where a page starts, and the",
    "   * routes refuse the two together.",
  ];

  // No `default` arm, for the same reason as `listQuery`.
  switch (cursorOrders(input.resource).kind) {
    case "every":
      return [...byCursor, "   * A page with no `next` is the last.", ...together];
    case "some":
      return [
        ...byCursor,
        "   * A page with no `next` is the last, except where the list is sorted by a",
        "   * field of long text. Such an order has no cursor, which is why this takes",
        "   * no `after` beside it: no page of it has a `next`, the routes refuse",
        "   * `after`, and it is read on by `offset`, as far as `total`.",
        ...together,
      ];
    case "none":
      return [
        "   * A page of the list, which is read on by `offset`, as far as the page's",
        "   * `total`. This list has no cursor, in any order: a cursor holds a record's",
        "   * key, and the key here is text of no length a cursor has room for. So a",
        "   * page has no `next`, and this takes no `after`, which the routes refuse.",
        "   *",
        "   * Read by `offset`, a list repeats a record or skips one when another is",
        "   * made or removed between two pages.",
      ];
  }
};

const members = (
  input: ClientAdapterInput,
  names: ClientNames,
): Readonly<Record<Operation, string>> => {
  const { server } = input;
  // The version a write may go over: asked for last, and only of formation's
  // own routes, which are the ones that read it.
  const held = isOurs(input) ? ", version?: string" : "";

  const query = `query?: ${listQuery(input)}`;

  return {
    list: [
      ...(isOurs(input) ? ["/**", ...listNote(input), "   */"] : []),
      `list: (${query}) => Promise<${names.replies.list}>;`,
      ...(exportsCsv(input)
        ? [
            "/**",
            "   * The same list as CSV: narrowed, sorted and paged as `list` is, but for",
            `   * \`limit\`, which is up to ${CSV_LIMIT}, and that where it is not given. A list longer`,
            "   * than that has a `total` more than its `rows`, and the rest is had with `offset`.",
            "   */",
            `listCsv: (${query}) => Promise<${names.csvReply}>;`,
          ]
        : []),
      ...(followsList(input)
        ? [
            followMember(
              followNames(names),
              narrows(input) ? server.names.filterType : undefined,
              tells(input.resource, server.kept),
              input.resource,
              followsOn(input),
            ),
          ]
        : []),
      ...(followsOn(input)
        ? [followOnMember(followOnNames(names, server), followsChanges(input))]
        : []),
    ].join("\n"),
    read: `read: (id: ${server.names.keyType}) => Promise<${names.replies.read}>;`,
    create: [
      `create: (body: ${names.bodyType}) => Promise<${names.replies.create}>;`,
      ...(importsCsv(input)
        ? [
            "/**",
            "   * A file of records, taken in: every one, or none. Its first row names the",
            "   * columns, each a field `create` takes; the rest are records, read as",
            `   * \`listCsv\` writes them. Up to ${MAX_CSV_BYTES} bytes and ${CSV_LIMIT} records, and an`,
            "   * issue of the file says the row it is on.",
            "   *",
            "   * Text is sent as UTF-8. A file somebody picked is better handed over as it",
            "   * is, as the `File` (a `Blob`): its bytes go untouched, so one that is not",
            "   * UTF-8 is refused as `malformed` at the row it stops being so. Read as text",
            "   * first, each byte the browser could not read would have become a stand-in",
            "   * character, and the file would be stored with them.",
            "   */",
            `createFromCsv: (csv: string | Blob) => Promise<${names.importReply}>;`,
          ]
        : []),
    ].join("\n"),
    update: [
      `update: (id: ${server.names.keyType}, body: ${names.bodyType}${held}) => Promise<${names.replies.update}>;`,
      ...(isOurs(input)
        ? [
            `revise: (id: ${server.names.keyType}, changes: ${names.changesType}, version?: string) => Promise<${names.reviseReply}>;`,
          ]
        : []),
    ].join("\n"),
    delete: `remove: (id: ${server.names.keyType}${held}) => Promise<${names.replies.delete}>;`,
  };
};

/**
 * A declaration the client may write above its factory: the name the rest of
 * the module calls it by, and its lines.
 */
type Helper = Readonly<{ name: string; lines: readonly string[] }>;

const helper = (name: string, lines: readonly string[]): Helper => ({ name, lines });

/** Whether a line is a comment, which can name a thing without using it. */
const isComment = (line: string): boolean => /^\s*(\/\/|\/\*|\*)/.test(line);

/**
 * The names some code is written in: what each run of words and dots starts
 * with, so `reply` of `reply.response.status` and `versionIn` of a spread
 * `...versionIn(`, and nothing of a member that follows something else. The
 * `.decode(` of a `TextDecoder` is therefore not taken for the client's own
 * `decode`. Text in double quotes is left out: a kind of reply, and in the
 * type of what points at a record the names of a schema's own fields, any of
 * which may be spelt as a helper is.
 */
const wordsOf = (lines: readonly string[]): readonly string[] =>
  lines
    .filter((line) => !isComment(line))
    .flatMap((line) => line.replace(/"(?:[^"\\]|\\.)*"/g, '""').split(/[^\w$.]+/))
    .map((run) => run.replace(/^\.{3}/, "").split(".")[0] ?? "");

/**
 * The helpers some code needs, in the order they are given: the ones it names,
 * the ones those name, and so on until nothing is added.
 *
 * Asked of the text and not of the resource, on purpose. Each helper used to
 * be written under a question of its own about the operations (does any
 * method read a record? is there a list?), and each caller was written under
 * another, so the two could disagree: a resource that only deletes and is
 * pointed at had `referrerIn` and none of the four names it is written in.
 * There is no second question here to get wrong. A helper is written exactly
 * when something written names it, which is also what `noUnusedLocals` asks
 * where this code lands: one declared and never named does not compile there.
 */
const reached = (helpers: readonly Helper[], code: readonly string[]): readonly Helper[] => {
  const grow = (kept: readonly Helper[]): readonly Helper[] => {
    const words = wordsOf([...code, ...kept.flatMap(({ lines }) => lines)]);
    const named = helpers.filter(({ name }) => words.includes(name));

    // Nothing kept is ever dropped (its words are still there), so the same
    // count is the same helpers, and the count can only rise so far.
    return named.length === kept.length ? kept : grow(named);
  };

  return grow([]);
};

/**
 * Every reader of a reply there is, each under its name. Which of them a
 * client has is not decided here: see `reached`.
 *
 * Each reader looks before it types. The check is shallow on purpose. To know
 * a record's fields are right takes the validator, and importing that here
 * would pull the server's schema, and zod, into every browser bundle that
 * calls an API. What can be told for nothing is told: `null` is not a record,
 * and another server's 422 is not a list of issues.
 */
const readers = (input: ClientAdapterInput, names: ClientNames): readonly Helper[] => {
  const { resource, server, routes } = input;
  const remote =
    routes === undefined
      ? undefined
      : remoteReaders(routes, {
          wire: names.wireType,
          page: server.names.pageType,
          issue: server.names.issueType,
        });
  const moves = movesTold(input);

  return [
    helper("UNDECODED", [
      "// A body that is not JSON is not something these routes send, so it is a",
      "// value to test for rather than an exception to catch.",
      `const UNDECODED = Symbol("undecoded");`,
      "",
    ]),
    helper("decode", [
      "const decode = async (response: Response): Promise<unknown> => {",
      "try {",
      "return (await response.json()) as unknown;",
      "} catch {",
      "return UNDECODED;",
      "}",
      "};",
      "",
    ]),
    helper("typed", [
      "// The one place a reply's untyped JSON is given the type its route answers",
      "// with. Every reader below has looked at the value before it says so.",
      "const typed = <T>(value: unknown): T => value as T;",
      "",
    ]),
    helper("isObject", [
      "/** Whether a decoded value is an object, and not a list or null: the least a record is. */",
      "const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>",
      `  typeof value === "object" && value !== null && !Array.isArray(value);`,
      "",
    ]),
    helper(
      "recordIn",
      remote?.record ?? [
        "/**",
        " * A record out of a response, or `UNDECODED` when what came back is not one.",
        " * That it is an object is all that is asked. Whether its fields are right is",
        " * the validator's question, and the validator stays on the server: this",
        " * module takes nothing from there but types.",
        " */",
        `const recordIn = async (response: Response): Promise<${names.wireType} | typeof UNDECODED> => {`,
        "const value = await decode(response);",
        "",
        `return isObject(value) ? typed<${names.wireType}>(value) : UNDECODED;`,
        "};",
        "",
      ],
    ),
    helper("versionIn", [
      "/**",
      " * The version a record was answered with, to be spread into its reply: its",
      " * `ETag`, as it stands. Nothing where the answer had none, which is what a",
      " * proxy that takes the header away leaves, or a page on another origin whose",
      " * server does not let it be read. A write then names no version, and goes",
      " * over whatever is there, as it did before there were versions.",
      " */",
      "const versionIn = (response: Response): { version?: string } => {",
      `const version = response.headers.get("etag");`,
      "",
      "return version === null ? {} : { version };",
      "};",
      "",
    ]),
    helper("csvIn", [
      "/**",
      " * A file out of a response, as the text it is, or `UNDECODED` where it is not",
      " * CSV or did not arrive whole. Its byte order mark is kept: `response.text()`",
      " * would take it off, and a spreadsheet reads UTF-8 by it.",
      " *",
      " * CSV is what the answer's type says it is: the type itself, before any",
      " * parameter and in any case. A type that only starts as it does is another",
      " * type, and what it holds is not known to be a file of records.",
      " */",
      "const csvIn = async (response: Response): Promise<string | typeof UNDECODED> => {",
      `const type = (response.headers.get("content-type") ?? "").split(";")[0] ?? "";`,
      "",
      `if (type.trim().toLowerCase() !== ${tsString(CSV_MEDIA_TYPE)}) return UNDECODED;`,
      "",
      "try {",
      `return new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer());`,
      "} catch {",
      "return UNDECODED;",
      "}",
      "};",
      "",
    ]),
    helper("rowsIn", [
      "/**",
      " * How many records a file holds: its rows, but the one that names the",
      " * columns, and never fewer than none. A file with nothing in it has no such",
      " * row to leave out, and holds no records.",
      " *",
      " * A row ends at a line end, and one inside a cell is inside quotes, a quote",
      " * inside a cell being written twice, so a row ends where a line end comes",
      " * after an even number of quotes: in every other piece between them. The",
      " * routes end a row with CR LF. LF alone and CR alone end one too: whatever is",
      " * on the way may have written the lines again, and a file of records counted",
      " * as none would be said to hold none. What follows the last line end is a",
      " * row as well, where anything does.",
      " */",
      "const rowsIn = (csv: string): number => {",
      "const ended = csv",
      `.split('"')`,
      ".filter((_, at) => at % 2 === 0)",
      ".reduce((count, piece) => count + piece.split(/\\r\\n|\\r|\\n/).length - 1, 0);",
      "// The byte order mark is not a row, and nor is nothing at all.",
      `const unended = /[^\\r\\n]$/.test(csv.replace(/^\\uFEFF/, "")) ? 1 : 0;`,
      "",
      "return Math.max(0, ended + unended - 1);",
      "};",
      "",
    ]),
    helper("totalIn", [
      "/**",
      " * How many records the list has as it was narrowed: `X-Total-Count`, where",
      " * it is a whole number, and `UNDECODED` where it is not one or not there.",
      " *",
      " * A whole number as the routes write one: digits and nothing else. `Number`",
      " * alone reads the empty text as 0, which is a list of none, and takes",
      " * `1e3` and `0x10` for numbers too.",
      " */",
      "const totalIn = (response: Response): number | typeof UNDECODED => {",
      `const sent = response.headers.get("x-total-count") ?? "";`,
      "const total = /^[0-9]+$/.test(sent) ? Number(sent) : Number.NaN;",
      "",
      "return Number.isSafeInteger(total) ? total : UNDECODED;",
      "};",
      "",
    ]),
    helper(
      "pageIn",
      remote?.page ?? [
        "/**",
        " * A page out of a response, held to the same standard: a list of objects, how",
        uncursored(input)
          ? " * many there are in all."
          : " * many there are in all, and where the page after it starts, where it says.",
        " */",
        `const pageIn = async (response: Response): Promise<OnTheWire<${server.names.pageType}> | typeof UNDECODED> => {`,
        "const value = await decode(response);",
        "",
        "return isObject(value) &&",
        `Array.isArray(value["items"]) &&`,
        `value["items"].every(isObject) &&`,
        // No `next` is looked for where formation's own routes never send
        // one, and the page is typed without. Anybody else's page is held to
        // what it always was.
        ...(uncursored(input)
          ? [`typeof value["total"] === "number"`]
          : [
              `typeof value["total"] === "number" &&`,
              `(value["next"] === undefined || typeof value["next"] === "string")`,
            ]),
        `? typed<OnTheWire<${server.names.pageType}>>(value)`,
        ": UNDECODED;",
        "};",
        "",
      ],
    ),
    helper("referrerIn", [
      "/**",
      " * What points at a record, out of a 409 that says so, or `UNDECODED` when the",
      " * body is not that: a 409 is also a record written to while a write was on",
      " * its way, and whatever stands in front of the routes can answer one too.",
      " */",
      `const referrerIn = async (response: Response): Promise<${referrerType(resource)} | typeof UNDECODED> => {`,
      "const value = await decode(response);",
      `const by = isObject(value) && value["error"] === "referenced" ? value["by"] : undefined;`,
      "",
      `return isObject(by) && typeof by["resource"] === "string" && typeof by["field"] === "string"`,
      `? typed<${referrerType(resource)}>(by)`,
      ": UNDECODED;",
      "};",
      "",
    ]),
    ...(moves === undefined
      ? []
      : [
          helper("STATE_WORDS", [
            `/** The words \`${inComment(moves.field)}\` may hold: what a word a 409 names is held to. */`,
            `const STATE_WORDS: readonly string[] = [${moves.words.map((word) => tsString(word)).join(", ")}];`,
            "",
          ]),
          helper("notAMoveIn", [
            "/**",
            " * What a 409 says of a write that is no move, or `UNDECODED` when the body is",
            " * not exactly that: a 409 is also a record written to while a write was on",
            " * its way, and whatever stands in front of the routes can answer one too.",
            " *",
            " * Nothing of the body is handed on as it came. The reply is made here, of",
            " * the field this client was generated for and of words that are the",
            " * schema's: a body that names any other is not the routes' own.",
            " */",
            `const notAMoveIn = async (response: Response): Promise<${notAMoveType(moves)} | typeof UNDECODED> => {`,
            "const value = await decode(response);",
            "",
            `if (!isObject(value) || value["error"] !== "not_a_move" || value["field"] !== ${tsString(moves.field)}) return UNDECODED;`,
            "",
            `const from = value["from"];`,
            `const listed: unknown = value["moves"];`,
            "",
            `return typeof from === "string" &&`,
            "Array.isArray(listed) &&",
            `listed.every((word) => typeof word === "string" && STATE_WORDS.includes(word))`,
            `? { kind: "not_a_move", field: ${tsString(moves.field)}, from, moves: typed<readonly (${wordsType(moves)})[]>([...listed]) }`,
            ": UNDECODED;",
            "};",
            "",
          ]),
        ]),
    helper("isIssue", [
      "const isIssue = (value: unknown): boolean =>",
      `  isObject(value) && typeof value["path"] === "string" && typeof value["message"] === "string";`,
      "",
    ]),
    helper(
      "issuesIn",
      remote?.issues ?? [
        "/**",
        " * The issues out of a 422, or `UNDECODED` when the body is not these routes'",
        " * own. A 422 is not theirs alone: a gateway on the way can answer one too, and",
        " * what it says is not a list of issues.",
        " */",
        `const issuesIn = async (response: Response): Promise<readonly ${server.names.issueType}[] | typeof UNDECODED> => {`,
        "const value = await decode(response);",
        "",
        "return isObject(value) &&",
        `value["error"] === "invalid" &&`,
        `Array.isArray(value["issues"]) &&`,
        `value["issues"].every(isIssue)`,
        `? typed<readonly ${server.names.issueType}[]>(value["issues"])`,
        ": UNDECODED;",
        "};",
        "",
      ],
    ),
    helper("isCount", [
      "/** Whether a decoded value is a whole number of at least `least`. */",
      "const isCount = (value: unknown, least: number): value is number =>",
      `typeof value === "number" && Number.isSafeInteger(value) && value >= least;`,
      "",
    ]),
    helper("createdIn", [
      "/** How many records a file stored, out of its 201, or `UNDECODED`. */",
      "const createdIn = async (response: Response): Promise<number | typeof UNDECODED> => {",
      "const value = await decode(response);",
      "",
      `return isObject(value) && isCount(value["created"], 0) ? value["created"] : UNDECODED;`,
      "};",
      "",
    ]),
    helper("rowIn", [
      "/**",
      " * The row a file stopped being one on, out of its 400, or `UNDECODED` where",
      " * the 400 is not the routes' own.",
      " */",
      "const rowIn = async (response: Response): Promise<number | typeof UNDECODED> => {",
      "const value = await decode(response);",
      "",
      `return isObject(value) && value["error"] === "malformed" && isCount(value["row"], 1)`,
      `? value["row"]`,
      ": UNDECODED;",
      "};",
      "",
    ]),
    helper("rowIssuesIn", [
      "/**",
      " * A file's issues out of its 422, each with its row, and how many there were",
      " * in all; or `UNDECODED` where the 422 is not the routes' own.",
      " */",
      "const rowIssuesIn = async (",
      "response: Response,",
      `): Promise<Readonly<{ issues: readonly ${server.names.rowIssueType}[]; total: number }> | typeof UNDECODED> => {`,
      "const value = await decode(response);",
      "",
      "return isObject(value) &&",
      `value["error"] === "invalid" &&`,
      `Array.isArray(value["issues"]) &&`,
      `value["issues"].every((issue) => isIssue(issue) && isObject(issue) && isCount(issue["row"], 1)) &&`,
      `isCount(value["total"], value["issues"].length)`,
      `? { issues: typed<readonly ${server.names.rowIssueType}[]>(value["issues"]), total: value["total"] }`,
      ": UNDECODED;",
      "};",
      "",
    ]),
    ...(followsList(input) ? followReaders(followNames(names), followsChanges(input)) : []),
    ...(followsOn(input)
      ? followOnReaders(
          input,
          followOnNames(names, server),
          followRefusals(server).map(({ kind }) => kind),
        )
      : []),
  ];
};

/**
 * The answers a body can get before a record comes into it. A 413 is taken by
 * its status alone, as a 404 and a 409 are: whichever server on the way said
 * the body was too large, it was. A 422 is not, because `invalid` carries
 * issues, and only these routes' own 422 has any.
 */
const invalidReply: readonly string[] = [
  "if (reply.response.status === 422) {",
  "const issues = await issuesIn(reply.response);",
  "",
  `return issues === UNDECODED ? unexpected(reply.response) : { kind: "invalid", issues };`,
  "}",
];

/**
 * What a write that named a version can be told besides: 412 where the record
 * is not that one, and 409 where it was written to every time the routes were
 * about to write. A write that named none is told neither.
 */
const CHANGED_REPLY = `if (reply.response.status === 412) return { kind: "changed" };`;

const heldReplies: readonly string[] = [
  `if (reply.response.status === 409) return { kind: "conflict" };`,
  CHANGED_REPLY,
];

/**
 * A remove's 409 where another record can point at this one. Two things are
 * then said with that status, and only the body tells them apart: the routes'
 * own `referenced`, which says what points, and anything else, which is the
 * record written to while the remove was on its way.
 */
const referencedReply: readonly string[] = [
  "if (reply.response.status === 409) {",
  "const by = await referrerIn(reply.response);",
  "",
  `return by === UNDECODED ? { kind: "conflict" } : { kind: "referenced", by };`,
  "}",
];

/**
 * A write's 409 where a field of the record is its state. Two things are then
 * said with that status, as a remove's two are, and only the body tells them
 * apart: the routes' own `not_a_move`, and anything else, which is the record
 * written to while the write was on its way.
 */
const notAMoveReply: readonly string[] = [
  "if (reply.response.status === 409) {",
  "const unmoved = await notAMoveIn(reply.response);",
  "",
  `return unmoved === UNDECODED ? { kind: "conflict" } : unmoved;`,
  "}",
  CHANGED_REPLY,
];

const bodyReplies: readonly string[] = [
  `if (reply.response.status === 413) return { kind: "too_large" };`,
  ...invalidReply,
];

/**
 * What a route asks of whoever calls it, which decides what it can refuse
 * them with: nothing, that they be somebody, or more than that. More is a
 * role, or what a record rule asks: that the record be theirs to change, and
 * that they be known by a name a record can be kept under.
 */
type Asked = "nothing" | "identity" | "role";

/**
 * What the routes ask for an operation, read off the same rules the handlers
 * are generated from. A resource that has rules and none for this operation
 * is one whose operation is shut (`closedWhereUnstated`), so it is read here
 * as asking for a role: the answer to somebody known is 403.
 *
 * An operation a record rule reaches answers 403 too, whoever its grant is
 * open to, and that is said here and not left to how the grants happen to
 * fall: `namesCaller` is the handlers' own test for it, so a method has a
 * `forbidden` reply exactly where its route can answer one.
 */
const asked = (server: ServerBinding, operation: Operation): Asked => {
  const grant = server.guard?.access[operation];
  // A move of a record's state may ask for roles of its own, of an update
  // that whoever is signed in may send: `forbids` in the handlers.
  const byMove =
    operation === "update" &&
    (server.guard?.moves ?? []).some((move) => move.grant.kind === "roles");

  return server.guard === undefined || grant?.kind === "anyone"
    ? "nothing"
    : grant?.kind === "signed-in" && !namesCaller(server.kept)[operation] && !byMove
      ? "identity"
      : "role";
};

/**
 * The kinds of reply a method gains from what its route asks. Only the ones
 * the route can give: a caller who switches on `kind` is not made to handle a
 * `forbidden` that an operation open to whoever is signed in never answers.
 */
const REFUSALS: Readonly<Record<Asked, readonly Reply[]>> = {
  nothing: [],
  identity: [bare("unauthenticated")],
  role: [bare("unauthenticated"), bare("forbidden")],
};

/**
 * Reading those replies. By status alone, as `not_found` is: neither kind
 * carries anything a wrong body could mistype, and a 401 from a gateway in
 * front of the routes means what theirs does, that the caller has to come
 * back identified. They are read first, before the body's own answers, which
 * is the order the handlers give them in.
 */
const REFUSAL_REPLIES: Readonly<Record<Asked, readonly string[]>> = {
  nothing: [],
  identity: [`if (reply.response.status === 401) return { kind: "unauthenticated" };`],
  role: [
    `if (reply.response.status === 401) return { kind: "unauthenticated" };`,
    `if (reply.response.status === 403) return { kind: "forbidden" };`,
  ],
};

const refusals = (server: ServerBinding, operation: Operation): readonly Reply[] =>
  REFUSALS[asked(server, operation)];

const refusalReplies = (server: ServerBinding, operation: Operation): readonly string[] =>
  REFUSAL_REPLIES[asked(server, operation)];

const methods = (input: ClientAdapterInput): Readonly<Record<Operation, readonly string[]>> =>
  input.routes === undefined
    ? ownMethods(input)
    : remoteMethods(input.routes, keyGuard(input.resource));

const ownMethods = (input: ClientAdapterInput): Readonly<Record<Operation, readonly string[]>> => {
  const { resource, server } = input;

  return {
    list: [
      "list: async (query = {}) => {",
      `const reply = await call(() => listed(query), "GET");`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      ...refusalReplies(server, "list"),
      ...(narrows(input) ? invalidReply : []),
      "if (reply.response.status !== 200) return unexpected(reply.response);",
      "",
      "const page = await pageIn(reply.response);",
      "",
      `return page === UNDECODED ? unexpected(reply.response) : { kind: "ok", page };`,
      "},",
      // Asked and answered as the list is, by the same routes: only what is
      // accepted differs, and what a 200 is read as.
      "listCsv: async (query = {}) => {",
      `const reply = await call(() => listed(query), "GET", undefined, undefined, ${tsString(CSV_MEDIA_TYPE)});`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      ...refusalReplies(server, "list"),
      ...(narrows(input) ? invalidReply : []),
      "if (reply.response.status !== 200) return unexpected(reply.response);",
      "",
      "const csv = await csvIn(reply.response);",
      "const total = totalIn(reply.response);",
      "",
      "return csv === UNDECODED || total === UNDECODED",
      "? unexpected(reply.response)",
      `: { kind: "ok", csv, rows: rowsIn(csv), total };`,
      "},",
      ...(followsList(input)
        ? followMethod([...refusalReplies(server, "list"), ...invalidReply])
        : []),
      ...(followsOn(input) ? followOnMethod(followOnNames(clientNames(resource), server)) : []),
    ],
    read: [
      "read: async (id) => {",
      ...keyGuard(resource),
      `const reply = await call(() => one(id), "GET");`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      ...refusalReplies(server, "read"),
      `if (reply.response.status === 404) return { kind: "not_found" };`,
      "if (reply.response.status !== 200) return unexpected(reply.response);",
      "",
      "const record = await recordIn(reply.response);",
      "",
      "return record === UNDECODED",
      "  ? unexpected(reply.response)",
      `  : { kind: "found", record, ...versionIn(reply.response) };`,
      "},",
    ],
    create: [
      "create: async (body) => {",
      `const reply = await call(() => collection, "POST", body);`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      ...refusalReplies(server, "create"),
      ...bodyReplies,
      ...(resource.key.mintedBy === "client"
        ? [`if (reply.response.status === 409) return { kind: "conflict" };`]
        : []),
      "if (reply.response.status !== 201) return unexpected(reply.response);",
      "",
      "const record = await recordIn(reply.response);",
      "",
      "return record === UNDECODED",
      "  ? unexpected(reply.response)",
      `  : { kind: "created", record, ...versionIn(reply.response) };`,
      "},",
      ...(importsCsv(input)
        ? [
            "createFromCsv: async (csv) => {",
            "const reply = await sendCsv(csv);",
            "",
            `if (reply.kind === "unreachable") return reply;`,
            ...refusalReplies(server, "create"),
            `if (reply.response.status === 413) return { kind: "too_large" };`,
            "if (reply.response.status === 400) {",
            "const row = await rowIn(reply.response);",
            "",
            `return row === UNDECODED ? unexpected(reply.response) : { kind: "malformed", row };`,
            "}",
            "if (reply.response.status === 422) {",
            "const refused = await rowIssuesIn(reply.response);",
            "",
            `return refused === UNDECODED ? unexpected(reply.response) : { kind: "invalid", ...refused };`,
            "}",
            "if (reply.response.status !== 201) return unexpected(reply.response);",
            "",
            "const created = await createdIn(reply.response);",
            "",
            `return created === UNDECODED ? unexpected(reply.response) : { kind: "ok", created };`,
            "},",
          ]
        : []),
    ],
    update: [
      "update: async (id, body, version) => {",
      ...keyGuard(resource),
      `const reply = await call(() => one(id), "PUT", body, version);`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      ...refusalReplies(server, "update"),
      ...bodyReplies,
      `if (reply.response.status === 404) return { kind: "not_found" };`,
      // In place of the 409 that is taken by its status alone, where a field
      // of the record is its state: that one is read.
      ...(movesTold(input) === undefined ? heldReplies : notAMoveReply),
      "if (reply.response.status !== 200) return unexpected(reply.response);",
      "",
      "const record = await recordIn(reply.response);",
      "",
      "return record === UNDECODED",
      "  ? unexpected(reply.response)",
      `  : { kind: "replaced", record, ...versionIn(reply.response) };`,
      "},",
      "revise: async (id, changes, version) => {",
      ...keyGuard(resource),
      `const reply = await call(() => one(id), "PATCH", changes, version);`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      // A revise is an update to whoever wrote the rules, as it is to the handlers.
      ...refusalReplies(server, "update"),
      ...bodyReplies,
      `if (reply.response.status === 404) return { kind: "not_found" };`,
      ...(movesTold(input) === undefined ? heldReplies : notAMoveReply),
      "if (reply.response.status !== 200) return unexpected(reply.response);",
      "",
      "const record = await recordIn(reply.response);",
      "",
      "return record === UNDECODED",
      "  ? unexpected(reply.response)",
      `  : { kind: "revised", record, ...versionIn(reply.response) };`,
      "},",
    ],
    delete: [
      "remove: async (id, version) => {",
      ...keyGuard(resource),
      `const reply = await call(() => one(id), "DELETE", undefined, version);`,
      "",
      `if (reply.kind === "unreachable") return reply;`,
      ...refusalReplies(server, "delete"),
      `if (reply.response.status === 404) return { kind: "not_found" };`,
      // In place of the 409 that is taken by its status alone: this one is read.
      ...(tellsReferrer(input) ? [...referencedReply, CHANGED_REPLY] : heldReplies),
      "",
      `return reply.response.status === 204 ? { kind: "removed" } : unexpected(reply.response);`,
      "},",
    ],
  };
};

/** The path a resource's routes are at, as an example of one. */
const mountedAt = ({ resource, routes }: ClientAdapterInput): string =>
  routes?.collection ?? `/${resource.slug}`;

export const emitClient = (input: ClientAdapterInput): string => {
  const { resource, server } = input;
  const names = clientNames(resource);
  const noun = nounOf(resource);
  const replies = replyTypes(input, names);
  const signatures = members(input, names);
  const bodies = methods(input);
  const modelTypes = [
    // For the wire type, which a list needs as much as a read does: the page it
    // imports is typed by the server, and is mapped the same way.
    ...(decodes(resource) ? [server.names.recordType] : []),
    ...(addressesOne(resource) ? [server.names.keyType] : []),
    ...(writes(resource) ? [server.names.inputSchema] : []),
  ];
  // What is taken from the two modules a binding names beside the model's,
  // each with where it is.
  const taken: readonly Readonly<{ module: string; types: readonly string[] }>[] = [
    {
      module: server.repositoryModule,
      types: supports(resource, "list")
        ? [
            ...(narrows(input) ? [server.names.filterType] : []),
            server.names.pageType,
            ...(isOurs(input) ? [server.names.sortType] : []),
          ]
        : [],
    },
    // The one thing taken from the handlers module: the shape of an issue,
    // which is declared there because that is where a request is rejected.
    {
      module: server.handlersModule,
      types: [
        ...(carriesIssues(input) ? [server.names.issueType] : []),
        ...(importsCsv(input) ? [server.names.rowIssueType] : []),
      ],
    },
  ];

  return [
    ...(writes(resource) ? [`import type { z } from "zod";`, ""] : []),
    ...(modelTypes.length > 0
      ? [`import type { ${modelTypes.join(", ")} } from "./${server.modelModule}";`]
      : []),
    // One statement for each module, in the order they are first named. Two
    // beside TypeScript routes. One where a binding names a single module for
    // both, as the web side of routes in another language does: written as
    // two it would import from one module twice, which compiles, and which
    // the first lint rule a project turns on then reports in a generated file.
    ...taken
      .filter(({ module }, at) => taken.findIndex((other) => other.module === module) === at)
      .map(({ module }) => ({
        module,
        types: taken.filter((other) => other.module === module).flatMap((other) => other.types),
      }))
      .filter(({ types }) => types.length > 0)
      .map(({ module, types }) => `import type { ${types.join(", ")} } from "./${module}";`),
    "",
    ...(writes(resource)
      ? [
          "/**",
          ` * What a caller sends to create or replace ${article(noun)} ${noun}: the *input* side of the`,
          " * input validator, so a field the schema gives a default may be left out.",
          " */",
          `export type ${names.bodyType} = z.input<typeof ${server.names.inputSchema}>;`,
          "",
        ]
      : []),
    ...(supports(resource, "update") && isOurs(input)
      ? [
          "/**",
          ` * What a caller sends to revise ${article(noun)} ${noun}: any of its fields. One left out is kept`,
          " * as it is, and one sent as null is blanked. Only the record's own fields are",
          " * put in place: an object named here replaces the one held, whole.",
          " */",
          `export type ${names.changesType} = { readonly [Field in keyof ${names.bodyType}]?: ${names.bodyType}[Field] | null };`,
          "",
        ]
      : []),
    ...(decodes(resource) ? wireTypes(names, server.names.recordType, noun) : []),
    `export type ${names.optionsType} = Readonly<{`,
    `  /** Where the routes are mounted: \`${mountedAt(input)}\`, or \`https://api.example.com${mountedAt(input)}\`. */`,
    "  url: string;",
    "  /** Default: the global `fetch`. A test can pass the app's own request handler. */",
    "  fetch?: (url: string, init?: RequestInit) => Promise<Response>;",
    "  /**",
    "   * Sent with every request, an `Authorization` header for one. A function is called per",
    "   * request, and one that returns a promise is waited for: a token that is renewed.",
    "   */",
    "  headers?:",
    "    | Readonly<Record<string, string>>",
    "    | (() => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>);",
    ...(followsList(input) ? followOption(followsOn(input)) : []),
    "}>;",
    "",
    "/**",
    " * The two outcomes no route chose: the request never arrived, or what came",
    " * back is not an answer these routes give (a proxy's 502, a login page).",
    " */",
    `export type ${names.failureType} =`,
    `  | Readonly<{ kind: "unreachable"; cause: unknown }>`,
    `  | Readonly<{ kind: "unexpected"; status: number }>;`,
    "",
    ...resource.operations.flatMap((operation) => replies[operation]),
    "/**",
    ` * The ${noun} routes, called. Every method resolves to a reply to switch on;`,
    ...(followsList(input)
      ? [
          followsOn(input)
            ? " * none of them rejects, but for `follow` and `followOn` where what they call throws."
            : " * none of them rejects, but for `follow` where what it was given to call throws.",
        ]
      : [" * none of them rejects."]),
    " */",
    `export type ${names.clientType} = Readonly<{`,
    ...resource.operations.map((operation) => signatures[operation]),
    "}>;",
    "",
    // Only the readers the methods below call, and what those are written in.
    ...reached(
      readers(input, names),
      resource.operations.flatMap((operation) => bodies[operation]),
    ).flatMap(({ lines }) => lines),
    `const unexpected = (response: Response): ${names.failureType} => ({`,
    `  kind: "unexpected",`,
    "  status: response.status,",
    "});",
    "",
    ...(guardsKey(resource)
      ? [
          "/**",
          " * Whether a key is text no address can end in. The empty text is the",
          " * collection's own address, and every URL parser resolves `.` and `..` away,",
          " * percent-encoded or not, so a request for a record under one of them would",
          " * arrive somewhere else: at the collection, or at whatever is mounted above",
          ...(isOurs(input)
            ? [
                " * it. The routes never store a record under such a key, so the answer is",
                " * known, and it is given without sending a request that would go astray.",
              ]
            : [
                " * it. No request can ask for such a record, so none is sent that would go astray.",
              ]),
          " */",
          `const unaddressable = (id: ${server.names.keyType}): boolean => id === "" || id === "." || id === "..";`,
          "",
        ]
      : []),
    `export const ${names.factory} = (options: ${names.optionsType}): ${names.clientType} => {`,
    `const base = options.url.replace(/\\/$/, "");`,
    ...(asksCollection(resource)
      ? [
          `// A resource mounted at the root has an empty base; the collection is then "/".`,
          `const collection = base === "" ? "/" : base;`,
        ]
      : []),
    "const send = options.fetch ?? ((url, init) => fetch(url, init));",
    ...(exportsCsv(input)
      ? [
          "",
          "/**",
          " * The address a list is asked at, with what pages, narrows and orders it as",
          " * its query: one for `list` and `listCsv`, so that the two ask for one list.",
          " */",
          `const listed = (query: ${listQuery(input)}${followsChanges(input) ? ` & Readonly<{ ${CHANGES_ASKED} }>` : ""}): string => {`,
          // One way for every list, narrowed or not: the name of a field to sort by
          // is text a schema chose, and has to be encoded like any other.
          "// Written by `URLSearchParams`, which encodes a name and a value as a query",
          "// carries them and never throws: half a surrogate pair becomes U+FFFD, where",
          "// `encodeURIComponent` would throw out of a method that is not meant to.",
          "const pair = (name: string, value: string | number | boolean): [string, string] => [",
          "name,",
          "String(value),",
          "];",
          "const params = new URLSearchParams([",
          `...(query.limit === undefined ? [] : [pair("limit", query.limit)]),`,
          `...(query.offset === undefined ? [] : [pair("offset", query.offset)]),`,
          ...(cursored(input)
            ? [
                `...(query.after === undefined ? [] : [pair(${tsString(AFTER_PARAMETER)}, query.after)]),`,
              ]
            : []),
          ...(followsChanges(input)
            ? [
                "// Asked by `follow` alone. A page has no such thing to ask.",
                `...(query.${CHANGES_PARAMETER} === undefined ? [] : [pair(${tsString(CHANGES_PARAMETER)}, query.${CHANGES_PARAMETER})]),`,
              ]
            : []),
          ...(narrows(input)
            ? [
                "...Object.entries(query.filter ?? {}).flatMap(([name, value]) =>",
                "value === undefined ? [] : [pair(name, value)],",
                "),",
              ]
            : []),
          "// The field's name, with the sign before it that asks for the largest first.",
          "...(query.sort === undefined",
          "  ? []",
          `  : [pair(${tsString(SORT_PARAMETER)}, \`\${query.sort.descending === true ? ${tsString(SORT_DESCENDING)} : ""}\${query.sort.by}\`)]),`,
          "]).toString();",
          "",
          'return params === "" ? collection : `${collection}?${params}`;',
          "};",
        ]
      : []),
    ...(addressesOne(resource)
      ? [
          `const one = (id: ${server.names.keyType}): string => \`\${base}/\${encodeURIComponent(String(id))}\`;`,
        ]
      : []),
    "",
    "/**",
    " * Makes one request. Everything that can go wrong before an answer arrives is",
    " * inside the `try`, so that it is a reply and never a rejection: the caller's",
    " * own `headers` function throwing, an address or a body that cannot be",
    " * written down, a `fetch` that throws where it should reject, and the network.",
    " * The address is passed as a function for that reason: working it out can",
    " * throw too.",
    " */",
    "const call = async (",
    "  address: () => string,",
    "  method: string,",
    "  body?: unknown,",
    ...(isOurs(input)
      ? [
          "  // The version a write may go over, as the record was read with it.",
          "  version?: string,",
        ]
      : []),
    ...(exportsCsv(input)
      ? [
          "  // What to be answered in, where it is not JSON: CSV, for `listCsv`.",
          "  accept?: string,",
        ]
      : []),
    ...(followsList(input)
      ? ["  // What ends a request that would go on, for `follow`.", "  signal?: AbortSignal,"]
      : []),
    "): Promise<",
    `  Readonly<{ kind: "answered"; response: Response }> | Readonly<{ kind: "unreachable"; cause: unknown }>`,
    "> => {",
    "try {",
    "// Written down before the headers are waited for: what is sent is what the body held",
    "// when this was called, whatever its caller does with it meanwhile.",
    "const sent = body === undefined ? {} : { body: JSON.stringify(body) };",
    "const response = await send(address(), {",
    "method,",
    "headers: {",
    `...(typeof options.headers === "function" ? await options.headers() : options.headers),`,
    `...(body === undefined ? {} : { "content-type": "application/json" }),`,
    ...(isOurs(input) ? [`...(version === undefined ? {} : { "if-match": version }),`] : []),
    ...(exportsCsv(input) ? [`...(accept === undefined ? {} : { accept }),`] : []),
    "},",
    "...sent,",
    ...(followsList(input) ? ["...(signal === undefined ? {} : { signal }),"] : []),
    "});",
    "",
    `return { kind: "answered", response };`,
    "} catch (cause) {",
    `return { kind: "unreachable", cause };`,
    "}",
    "};",
    "",
    ...(importsCsv(input)
      ? [
          "/**",
          " * Sends a file of records, as `call` sends a body: everything that can go",
          " * wrong before an answer arrives is a reply. Text is sent as UTF-8, which is",
          " * what the routes read a file as, and a `Blob` as the bytes it holds: the",
          " * header below says what they are, whatever the `Blob`'s own type says.",
          " */",
          "const sendCsv = async (",
          "  csv: string | Blob,",
          "): Promise<",
          `  Readonly<{ kind: "answered"; response: Response }> | Readonly<{ kind: "unreachable"; cause: unknown }>`,
          "> => {",
          "try {",
          "const response = await send(collection, {",
          `method: "POST",`,
          "headers: {",
          `...(typeof options.headers === "function" ? await options.headers() : options.headers),`,
          `"content-type": ${tsString(`${CSV_MEDIA_TYPE}; charset=utf-8`)},`,
          "},",
          "body: csv,",
          "});",
          "",
          `return { kind: "answered", response };`,
          "} catch (cause) {",
          `return { kind: "unreachable", cause };`,
          "}",
          "};",
          "",
        ]
      : []),
    "return {",
    ...resource.operations.flatMap((operation) => bodies[operation]),
    "};",
    "};",
    "",
  ].join("\n");
};

/**
 * The two ways any method can end that no route chose (see the failure type).
 * Last among a method's answers here, as they are last in its reply type.
 */
const FAILURES: readonly string[] = ["unreachable", "unexpected"];

/** What the method for each operation is called. `delete` is not a name a method can be given gracefully. */
const METHODS: Readonly<Record<Operation, string>> = {
  list: "list",
  read: "read",
  create: "create",
  update: "update",
  delete: "remove",
};

const callsOf = (
  input: ClientAdapterInput,
  names: ClientNames,
): NonNullable<ClientAdapterOutput["calls"]> => {
  const replies = repliesOf(input, names);

  return {
    clientType: names.clientType,
    factory: names.factory,
    ...(narrows(input)
      ? {
          filter: {
            type: input.server.names.filterType,
            module: input.server.repositoryModule,
          },
        }
      : {}),
    // Every list of formation's takes an order, narrowed or not, so this goes
    // with the list and with nothing else about the resource.
    ...(supports(input.resource, "list") && isOurs(input)
      ? {
          sort: {
            type: input.server.names.sortType,
            module: input.server.repositoryModule,
          },
        }
      : {}),
    ...(input.routes?.list === undefined || countsItself(input.routes.list)
      ? {}
      : { uncounted: true }),
    // Answered as a list is, by the same routes, and so with what a list can be
    // answered with besides.
    ...(exportsCsv(input)
      ? {
          exported: {
            name: "listCsv",
            done: "ok",
            others: [...replies.list.others.map((reply) => reply.kind), ...FAILURES],
          },
        }
      : {}),
    // Sent to the create, and so refused as a create is, with what a file can
    // be told besides: its issues by row, where it stopped being CSV, its size.
    ...(importsCsv(input)
      ? {
          imported: {
            name: "createFromCsv",
            done: replies.import.done.kind,
            others: [...replies.import.others.map((reply) => reply.kind), ...FAILURES],
          },
        }
      : {}),
    // An update's second method, refused as an update is.
    ...(supports(input.resource, "update") && isOurs(input)
      ? {
          revised: {
            name: "revise",
            done: replies.revise.done.kind,
            others: [...replies.revise.others.map((reply) => reply.kind), ...FAILURES],
          },
        }
      : {}),
    // Refused as a list is, and ended in the ways only a connection can be.
    ...(followsList(input)
      ? {
          followed: {
            name: "follow",
            done: "ended",
            others: [
              ...["cut", "stopped", "busy"],
              ...replies.list.others.map((reply) => reply.kind),
              ...FAILURES,
            ],
            reply: names.followReply,
          },
        }
      : {}),
    methods: Object.fromEntries(
      input.resource.operations.map((operation) => [
        operation,
        {
          name: METHODS[operation],
          done: replies[operation].done.kind,
          others: [...replies[operation].others.map((reply) => reply.kind), ...FAILURES],
        },
      ]),
    ),
  };
};

export const fetchAdapter: ClientAdapter = (input) => {
  const names = clientNames(input.resource);

  return {
    module: CLIENT_MODULE,
    files: [{ path: `${CLIENT_MODULE}.ts`, content: emitClient(input) }],
    diagnostics: [],
    ...(decodes(input.resource) ? { recordType: names.wireType } : {}),
    calls: callsOf(input, names),
    publicValues: [names.factory],
    publicTypes: [
      names.clientType,
      names.optionsType,
      ...(writes(input.resource) ? [names.bodyType] : []),
      ...(supports(input.resource, "update") && isOurs(input) ? [names.changesType] : []),
      ...(decodes(input.resource) ? [names.wireType] : []),
      names.failureType,
      ...input.resource.operations.flatMap((operation) =>
        operation === "update" && isOurs(input)
          ? [names.replies[operation], names.reviseReply]
          : operation === "list" && exportsCsv(input)
            ? [
                names.replies[operation],
                names.csvReply,
                ...(followsList(input) ? [names.followEvent, names.followReply] : []),
                ...(followsOn(input) ? [names.followOnEvent, names.followOnReply] : []),
              ]
            : operation === "create" && importsCsv(input)
              ? [names.replies[operation], names.importReply]
              : [names.replies[operation]],
      ),
    ],
  };
};
