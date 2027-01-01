import { MAX_CALLS, MAX_KEY } from "../../golden-api/linked/src/graphql/graph";
import type { Request } from "./graphql-requests";

// What a federated subgraph is asked by its gateway, each request beside the
// status and the whole body the TypeScript service answers. The project is the
// linked one's four resources under the rules of the guarded one, with reads on
// record: `examples/golden-api/joined`, which `src/subgraph.test.ts` there asks.
//
// No Rust service and no Java one is a subgraph yet. The list is here, beside
// the ones the Rust service is held to, so that each is sent the same when it is.
// The body is written out, which `graphql-requests.ts` does not do: a service in
// another language can be held to it with no TypeScript one beside it.
//
// The records are the ones `staffed` makes (`graphql-asking.ts`), and `<core>`
// and the like stand for their keys.

export type SubgraphRequest = Request & Readonly<{ answered: string }>;

type Representation = Readonly<Record<string, unknown>>;

/** What each request is asked as: somebody with both roles, who may read all there is. */
const request = (said: string, body: unknown, due: number, answered: unknown): SubgraphRequest => ({
  said,
  body: JSON.stringify(body),
  due,
  answered: JSON.stringify(answered),
});

/** The query a router sends: every representation in one variable, and the fields of each type inside a fragment on it. */
export const routed = (selection: string, representations: unknown) => ({
  query: `query ($representations: [_Any!]!) { _entities(representations: $representations) { ${selection} } }`,
  variables: { representations },
});

const entities = (
  said: string,
  selection: string,
  representations: readonly Representation[],
  answered: readonly unknown[],
): SubgraphRequest =>
  request(said, routed(selection, representations), 200, { data: { _entities: answered } });

/** A request refused whole: one issue, in the routes' words, at a place of the document where there is one. */
const refusal = (
  path: string,
  message: string,
  at?: readonly [line: number, column: number],
): unknown => ({
  errors: [
    {
      message: `${path}: ${message}`,
      ...(at === undefined ? {} : { locations: [{ line: at[0], column: at[1] }] }),
      extensions: { error: "invalid", issues: [{ path, message }] },
    },
  ],
});

const refused = (
  said: string,
  body: unknown,
  path: string,
  message: string,
  at?: readonly [line: number, column: number],
): SubgraphRequest => request(said, body, 422, refusal(path, message, at));

const team = (id: unknown): Representation => ({ __typename: "Team", id });
const badge = (code: unknown): Representation => ({ __typename: "Badge", code });
const desk = (number: unknown): Representation => ({ __typename: "Desk", number });
const member = (id: unknown): Representation => ({ __typename: "Member", id });

/** The same representation so many times. */
export const repeated = (many: number, one: Representation): readonly Representation[] =>
  Array.from({ length: many }, () => one);

const CORE = "Core \u{1f600} \u{e9}";
const NOT_THERE = "00000000-0000-4000-8000-000000000000";

/** What is answered, record by record, in the order it was asked. */
export const REPRESENTED: readonly SubgraphRequest[] = [
  entities("one record", "... on Team { name }", [team("<core>")], [{ name: CORE }]),
  entities(
    "a record of each type, each by its own kind of key",
    "__typename ... on Team { id name } ... on Badge { colour } ... on Desk { floor } ... on Member { name }",
    [desk(7), member("<bob>"), badge("B-1"), team("<core>")],
    [
      { __typename: "Desk", floor: 2 },
      { __typename: "Member", name: "Bob" },
      { __typename: "Badge", colour: "red" },
      { __typename: "Team", id: "<core>", name: CORE },
    ],
  ),
  entities(
    "records in the order they were asked for, one of them twice and one not there",
    "... on Badge { code }",
    [badge("B-2"), badge("B-9"), badge("B-1"), badge("B-2")],
    [{ code: "B-2" }, null, { code: "B-1" }, { code: "B-2" }],
  ),
  entities("none at all", "... on Team { name }", [], []),
  entities(
    "a whole number as the text it is written as",
    "... on Desk { number }",
    [desk("7"), desk(7)],
    [{ number: 7 }, { number: 7 }],
  ),
  entities(
    "keys that could be no record's",
    "__typename",
    [
      team("nobody"),
      team(""),
      team(5),
      badge("x\u0000y"),
      desk("nobody"),
      desk(-1),
      team(NOT_THERE),
    ],
    [null, null, null, null, null, null, null],
  ),
  entities(
    "a key longer than any key is",
    "... on Badge { code }",
    [badge("B".repeat(MAX_KEY + 1)), badge("B-1")],
    [null, { code: "B-1" }],
  ),
  entities(
    "the records that an entity's own fields point at",
    "... on Member { name team { name } mentor { name badgeCodeRecord { colour } } deskNumberRecord { floor } }",
    [member("<bob>")],
    [
      {
        name: "Bob",
        team: { name: CORE },
        mentor: { name: "Ada", badgeCodeRecord: { colour: "red" } },
        deskNumberRecord: null,
      },
    ],
  ),
  entities(
    "a type asked about that no representation is of",
    "... on Team { name } ... on Badge { code }",
    [team("<core>")],
    [{ name: CORE }],
  ),
  entities(
    "fragments on the union, inside one another and by name",
    "... on _Entity { ... on Badge { code } ... { __typename } }",
    [badge("B-1"), desk(7)],
    [{ code: "B-1", __typename: "Badge" }, { __typename: "Desk" }],
  ),
  request(
    "a fragment that is spread",
    {
      query:
        "query Q($r: [_Any!]!) { _entities(representations: $r) { ...T } } fragment T on Team { name }",
      variables: { r: [team("<core>")] },
      operationName: "Q",
    },
    200,
    { data: { _entities: [{ name: CORE }] } },
  ),
  request(
    "two of them under names of their own, as a router puts two fetches in one",
    {
      query:
        "query ($a: [_Any!]!, $b: [_Any!]!) { _entities_0: _entities(representations: $a) { ... on Badge { code } } _entities_1: _entities(representations: $b) { ... on Desk { floor } } }",
      variables: { a: [badge("B-1")], b: [desk(30)] },
    },
    200,
    { data: { _entities_0: [{ code: "B-1" }], _entities_1: [{ floor: 1 }] } },
  ),
  request(
    "representations written in the document, one of them in a variable",
    {
      query:
        'query ($one: _Any!) { _entities(representations: [{ __typename: "Desk", number: 7 }, $one]) { ... on Desk { floor } ... on Badge { code } } }',
      variables: { one: badge("B-2") },
    },
    200,
    { data: { _entities: [{ floor: 2 }, { code: "B-2" }] } },
  ),
  request(
    "one that is no list, which the language reads as a list of it",
    routed("... on Badge { code }", badge("B-1")),
    200,
    { data: { _entities: [{ code: "B-1" }] } },
  ),
  request(
    "the variable's own default, where it was not sent",
    {
      query:
        'query ($r: [_Any!]! = [{ __typename: "Badge", code: "B-1" }]) { _entities(representations: $r) { ... on Badge { code } } }',
    },
    200,
    { data: { _entities: [{ code: "B-1" }] } },
  ),
  request(
    "beside a field of this service's own",
    {
      query:
        'query ($r: [_Any!]!) { badge(id: "B-1") { colour } _entities(representations: $r) { ... on Badge { code } } }',
      variables: { r: [badge("B-1")] },
    },
    200,
    { data: { badge: { colour: "red" }, _entities: [{ code: "B-1" }] } },
  ),
];

/** A value inside so many lists. */
const nested = (depth: number): unknown =>
  JSON.parse(`${"[".repeat(depth)}${"]".repeat(depth)}`) as unknown;

/** The variable is at the same place in every query `routed` writes. */
const DECLARED = [1, 8] as const;
const UNFIT = "Do not fit what the query declares them as";

/** One bad representation, after a good one: the request is refused whole, and nothing is asked for the good one. */
const unfit = (said: string, representation: unknown): SubgraphRequest =>
  refused(
    said,
    routed("... on Badge { code }", [badge("B-1"), representation]),
    "variables",
    UNFIT,
    DECLARED,
  );

/** What is no representation: 422, in words that say nothing of what was sent. */
export const UNREPRESENTED: readonly SubgraphRequest[] = [
  unfit("one with no type", { code: "B-1" }),
  unfit("one whose type is no text", { __typename: 5, code: "B-1" }),
  unfit("one of a type there is not", { __typename: "Nobody", id: "1" }),
  unfit("one of a type that is no entity", { __typename: "BadgePage", total: 1 }),
  unfit("one of a type every object has the name of", { __typename: "constructor", id: "1" }),
  unfit("one with no key", { __typename: "Badge" }),
  unfit("one whose key is under another type's name for it", { __typename: "Badge", id: "B-1" }),
  unfit("one with more than its key", { __typename: "Badge", code: "B-1", colour: "red" }),
  unfit("one whose key is null", badge(null)),
  unfit("one whose key is yes or no", badge(true)),
  unfit("one whose key is a part of a number", desk(7.5)),
  unfit("one whose key is a list", badge(["B-1"])),
  unfit("one whose key is an object", badge({ code: "B-1" })),
  unfit("one nested deep", badge(nested(2_000))),
  unfit("text", "Badge"),
  unfit("a list", [badge("B-1")]),
  unfit("null", null),
  refused(
    "null for all of them",
    routed("... on Badge { code }", null),
    "variables",
    UNFIT,
    DECLARED,
  ),
  refused(
    "one in the document whose key is in a variable",
    {
      query:
        'query ($code: ID!) { _entities(representations: [{ __typename: "Badge", code: $code }]) { ... on Badge { code } } }',
      variables: { code: "B-1" },
    },
    "query",
    "Does not fit the schema",
    [1, 50],
  ),
  refused(
    "a field asked of no type",
    routed("code", [badge("B-1")]),
    "query",
    "Does not fit the schema",
    [1, 85],
  ),
];

/** Every record the request names is counted before any is asked for. */
export const COUNTED: readonly SubgraphRequest[] = [
  refused(
    "one more than there are reads",
    routed("... on Badge { code }", repeated(MAX_CALLS + 1, badge("B-1"))),
    "query",
    `Asks for more than ${MAX_CALLS} reads, counting one for every record that points at another and one for every etag and one for every representation`,
  ),
  refused(
    "as many that could not be read",
    routed(
      "... on Badge { code }",
      Array.from({ length: MAX_CALLS + 1 }, () => 5),
    ),
    "query",
    `Asks for more than ${MAX_CALLS} reads, counting one for every record that points at another and one for every etag and one for every representation`,
  ),
  refused(
    "as many in two lists together",
    {
      query:
        "query ($a: [_Any!]!, $b: [_Any!]!) { a: _entities(representations: $a) { __typename } b: _entities(representations: $b) { __typename } }",
      variables: { a: repeated(MAX_CALLS, badge("B-1")), b: [badge("B-1")] },
    },
    "query",
    `Asks for more than ${MAX_CALLS} reads, counting one for every record that points at another and one for every etag and one for every representation`,
  ),
  refused(
    "records that each point at another, which is read too",
    routed("... on Member { team { name } }", repeated(101, member("<ada>"))),
    "query",
    `Asks for more than ${MAX_CALLS} reads, counting one for every record that points at another and one for every etag and one for every representation`,
  ),
  refused(
    "records whose version is asked for, which is a read of each too",
    routed("... on Badge { etag }", repeated(101, badge("B-1"))),
    "query",
    `Asks for more than ${MAX_CALLS} reads, counting one for every record that points at another and one for every etag and one for every representation`,
  ),
  refused(
    "more fields in all, counting each for every record",
    routed(`... on Badge { ${"code ".repeat(50)}}`, repeated(MAX_CALLS, badge("B-1"))),
    "query",
    "Asks for more than 10000 fields in all, counting each for every record it is asked of",
  ),
  refused(
    "a field of a record under another name",
    routed("... on Badge { c: code }", [badge("B-1")]),
    "query",
    "Asks for _service, or a field below Query or Mutation, under another name, which only the other fields of those two may be",
  ),
  refused(
    "the schema twice",
    { query: "{ a: _service { sdl } b: _service { sdl } }" },
    "query",
    "Asks for _service, or a field below Query or Mutation, under another name, which only the other fields of those two may be",
  ),
  refused(
    "the schema twice, in a fragment",
    { query: "{ ...S } fragment S on Query { a: _service { sdl } b: _service { sdl } }" },
    "query",
    "Asks for _service, or a field below Query or Mutation, under another name, which only the other fields of those two may be",
  ),
  refused(
    "the schema about itself",
    { query: "{ _service { sdl } __schema { queryType { name } } }" },
    "query",
    "Asks the schema about itself, which this service does not answer",
  ),
];

/** One entry on record, as the services write one: with nothing of when, or of which request. */
type Entry = Readonly<Record<string, unknown>>;

/**
 * One request as each kind of caller, in the words `CALLERS` has for them
 * (`graphql-services.ts`): what each is answered, and what goes on record of it.
 * A badge is anybody's to read, a desk that of whoever is signed in, a member a
 * clerk's or an auditor's, and a team an auditor's. So each caller is answered
 * some of the four, and is told of the rest what a field is told.
 */
export const ASKED_OF_ALL = routed(
  "... on Team { name } ... on Badge { colour } ... on Desk { floor } ... on Member { name }",
  [team("<core>"), badge("B-1"), desk(7), member("<ada>"), team(NOT_THERE)],
);

const UNKNOWN = "Not answered: the service could not identify who is asking.";
const CLOSED = "Not answered: this is not open to whoever is asking.";

/** By caller: for the five representations, in order, the record, or null with the status it was refused with. */
export const BY_CALLER: Readonly<
  Record<string, Readonly<{ statuses: readonly number[]; data: readonly unknown[] }>>
> = {
  nobody: {
    statuses: [401, 200, 401, 401, 401],
    data: [null, { colour: "red" }, null, null, null],
  },
  "a caller with no role": {
    statuses: [403, 200, 200, 403, 403],
    data: [null, { colour: "red" }, { floor: 2 }, null, null],
  },
  "a clerk": {
    statuses: [403, 200, 200, 200, 403],
    data: [null, { colour: "red" }, { floor: 2 }, { name: "Ada" }, null],
  },
  "an auditor": {
    statuses: [200, 200, 200, 200, 404],
    data: [{ name: CORE }, { colour: "red" }, { floor: 2 }, { name: "Ada" }, null],
  },
  "a clerk who is an auditor": {
    statuses: [200, 200, 200, 200, 404],
    data: [{ name: CORE }, { colour: "red" }, { floor: 2 }, { name: "Ada" }, null],
  },
};

/** What is said of a refusal, by its status. A record that is not there is null, and nothing is said. */
export const SAID: ReadonlyMap<number, string> = new Map([
  [401, UNKNOWN],
  [403, CLOSED],
]);

/** What goes on record of `ASKED_OF_ALL`: a read of each, by its key, with what it was answered. */
export const onRecord = (statuses: readonly number[]): readonly Entry[] =>
  [
    { resource: "teams", operation: "read", key: "<core>" },
    { resource: "badges", operation: "read", key: "B-1" },
    { resource: "desks", operation: "read", key: "7" },
    { resource: "members", operation: "read", key: "<ada>" },
    { resource: "teams", operation: "read", key: NOT_THERE },
  ].map((entry, at) => ({ ...entry, status: statuses[at] }));
