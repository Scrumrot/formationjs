import { MAX_NAME } from "../../golden-api/joined/hono/src/graphql/graph";
import { MAX_CALLS, MAX_KEY } from "../../golden-api/linked/src/graphql/graph";
import type { Request } from "./graphql-requests";

// What a federated subgraph is asked by its gateway, each request beside the
// status and the whole body the TypeScript service answers. The project is the
// linked one's four resources under the rules of the guarded one, with reads on
// record: `examples/golden-api/joined`, which `src/subgraph.test.ts` there asks.
//
// The Rust service is sent the same (`subgraph.test.ts`, beside this). No Java one
// is a subgraph yet. The body is written out, which `graphql-requests.ts` does not
// do: a service in another language can be held to it with no TypeScript one beside
// it.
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
  // Read as the nearest number there is, whose digits are another record's key.
  unfit("one whose key is a number past the ones that are read as themselves", desk(2 ** 53)),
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
  // Over by what the representations count by themselves, one each: the field, and for
  // each record its fragment and the 48 fields in it, come to 9,850.
  refused(
    "as many fields, counting each representation as one",
    routed(`... on Badge { ${"code ".repeat(48)}}`, repeated(MAX_CALLS, badge("B-1"))),
    "query",
    "Asks for more than 10000 fields in all, counting each for every record it is asked of",
  ),
  refused(
    "the schema about itself",
    { query: "{ _service { sdl } __schema { queryType { name } } }" },
    "query",
    "Asks the schema about itself, which this service does not answer",
  ),
];

/** A selection of the record of one member, asked for by its field. */
const ofBob = (selection: string): string => `{ member(id: "<bob>") { ${selection} } }`;

/** A name of so many characters. */
const long = (characters: number): string => "n".repeat(characters);

/**
 * Fields of a record under another name, which a gateway passes on from its own
 * caller: each is answered under the name it was given.
 */
export const RENAMED: readonly SubgraphRequest[] = [
  entities(
    "a field of a record under another name",
    "... on Badge { c: code }",
    [badge("B-1")],
    [{ c: "B-1" }],
  ),
  entities(
    "fields of two types under one name, and ones a router renames since their types differ",
    "... on Team { x: name } ... on Member { x: name } ... on Badge { n_0: colour } ... on Desk { n_1: floor }",
    [team("<core>"), member("<ada>"), badge("B-1"), desk(7)],
    [{ x: CORE }, { x: "Ada" }, { n_0: "red" }, { n_1: 2 }],
  ),
  entities(
    "one field of two types, under a name for each",
    "... on Team { x: name } ... on Member { y: name }",
    [team("<core>"), member("<bob>")],
    [{ x: CORE }, { y: "Bob" }],
  ),
  entities(
    "a field twice under one name, which the language makes one",
    "... on Team { x: name } ... { ... on Team { x: name } }",
    [team("<core>")],
    [{ x: CORE }],
  ),
  request(
    "a record that is pointed at under another name, and its fields",
    { query: ofBob("chief: mentor { called: name pass: badgeCodeRecord { c: colour } } n: name") },
    200,
    {
      data: { member: { chief: { called: "Ada", pass: { c: "red" } }, n: "Bob" } },
    },
  ),
  request(
    "one field of two records, under a name for each",
    { query: ofBob("a: name mentor { b: name } team { c: name }") },
    200,
    { data: { member: { a: "Bob", mentor: { b: "Ada" }, team: { c: CORE } } } },
  ),
  request(
    "the key and the type under their own names beside another, as a gateway asks for both",
    { query: ofBob("ref: id id kind: __typename __typename team { __typename ref: id id }") },
    200,
    {
      data: {
        member: {
          ref: "<bob>",
          id: "<bob>",
          kind: "Member",
          __typename: "Member",
          team: { __typename: "Team", ref: "<core>", id: "<core>" },
        },
      },
    },
  ),
  request(
    "the key and the type under two names that are not their own",
    { query: ofBob("a: id b: id k: __typename l: __typename") },
    200,
    { data: { member: { a: "<bob>", b: "<bob>", k: "Member", l: "Member" } } },
  ),
  // A gateway makes up a name for the key where its caller gave the key's own to
  // another field.
  request(
    "the key under two names, where its own is another field's",
    { query: ofBob("id: name ref: id __typename __mesh_rss_id: id") },
    200,
    {
      data: {
        member: { id: "Bob", ref: "<bob>", __typename: "Member", __mesh_rss_id: "<bob>" },
      },
    },
  ),
  request(
    "the fields of a page under their own names, written as names for them",
    {
      query:
        '{ badges(filter: { code: { is: "B-1" } }) { total: total items: items { code: code } } }',
    },
    200,
    { data: { badges: { total: 1, items: [{ code: "B-1" }] } } },
  ),
  request(
    "the schema under its own name, written as a name for it",
    { query: "{ _service: _service { __typename: __typename } }" },
    200,
    { data: { _service: { __typename: "_Service" } } },
  ),
  request(
    "the fields of each record of a page",
    { query: '{ badges(filter: { code: { is: "B-1" } }) { total items { c: code } } }' },
    200,
    { data: { badges: { total: 1, items: [{ c: "B-1" }] } } },
  ),
  request(
    "two questions of one record, each with a name for the same field",
    { query: '{ a: badge(id: "B-1") { x: colour } b: badge(id: "B-1") { y: colour } }' },
    200,
    { data: { a: { x: "red" }, b: { y: "red" } } },
  ),
  request("a name as long as one may be", { query: ofBob(`${long(MAX_NAME)}: name`) }, 200, {
    data: { member: { [long(MAX_NAME)]: "Bob" } },
  }),
];

const misnamed = (said: string, body: unknown): SubgraphRequest =>
  refused(
    said,
    body,
    "query",
    `Gives a field a name it may not have: _service, what it answers and the fields of a page keep their own, and a field of a record is asked for under one name alone, of at most ${MAX_NAME} characters, or its key and __typename under two`,
  );

/**
 * One value under two names, in each way two selections can come to be of one
 * record. It would be one large value as often as a document has room for names.
 */
export const MISNAMED: readonly SubgraphRequest[] = [
  misnamed("a field twice", { query: ofBob("a: name b: name") }),
  misnamed("a field under its own name and another", { query: ofBob("name b: name") }),
  misnamed("a field under another name and its own", { query: ofBob("b: name name") }),
  misnamed("a field twice, in two fragments", {
    query: `${ofBob("...A ...B")} fragment A on Member { a: name } fragment B on Member { b: name }`,
  }),
  misnamed("a field twice, in fragments inside fragments", {
    query: `${ofBob("...A ... { ... on Member { ...C } }")} fragment A on Member { ...B } fragment B on Member { a: name } fragment C on Member { ... { b: name } }`,
  }),
  misnamed("a field twice, in two selections that are one record's", {
    query: '{ member(id: "<bob>") { a: name } member(id: "<bob>") { b: name } }',
  }),
  misnamed("a field twice, of a record that is pointed at from two selections", {
    query: ofBob("team { a: name } ... { team { b: name } }"),
  }),
  misnamed("a record that is pointed at, twice", {
    query: ofBob("a: team { name } b: team { name }"),
  }),
  misnamed("a field twice, of each record of a page", {
    query: "{ members { items { a: name } items { b: name } } }",
  }),
  misnamed("a field twice, of a record that was just written", {
    query: 'mutation { createTeam(input: { name: "x" }) { a: name b: name } }',
  }),
  misnamed(
    "a field twice, of the records a gateway asks for",
    routed("... on Team { a: name b: name }", [team("<core>")]),
  ),
  misnamed(
    "a field twice, in two fragments on the records a gateway asks for",
    routed("... on Team { a: name } ... on Badge { code } ... { ... on Team { b: name } }", [
      team("<core>"),
    ]),
  ),
  misnamed(
    "a field twice, where one of the two is left out",
    routed("... on Team { a: name b: name @include(if: false) }", [team("<core>")]),
  ),
  misnamed("the key under three names", { query: ofBob("a: id b: id c: id") }),
  misnamed("the key under its own name and two more", { query: ofBob("a: id id b: id") }),
  misnamed("the key under three names, in two selections that are one record's", {
    query: '{ member(id: "<bob>") { a: id b: id } member(id: "<bob>") { id } }',
  }),
  misnamed("the type under three names", {
    query: ofBob("a: __typename b: __typename __typename"),
  }),
  misnamed("the key of another type under its own name and another", {
    query: ofBob("teamId t: teamId"),
  }),
  // The count is made before a document is held to the schema, and no record
  // here holds an object: so these two are of fields there are not.
  misnamed("a field twice, of a value inside a record", {
    query: ofBob("nothing { a: part b: part }"),
  }),
  misnamed("a field twice, of a value deeper inside a record", {
    query: ofBob("nothing { more { a: part } more { b: part } }"),
  }),
  // Under one name it may be, and then it is the schema that refuses it.
  refused(
    "a field of a value inside a record, under one name",
    { query: ofBob("nothing { a: part }") },
    "query",
    "Does not fit the schema",
    [1, 56],
  ),
  misnamed("a name longer than one may be", { query: ofBob(`${long(MAX_NAME + 1)}: name`) }),
  // A key may have two names. Each is held to the length, the second as the first.
  misnamed("a second name for the key that is longer than one may be", {
    query: ofBob(`a: id ${long(MAX_NAME + 1)}: id`),
  }),
  misnamed("a first name for the key that is longer than one may be", {
    query: ofBob(`${long(MAX_NAME + 1)}: id a: id`),
  }),
  misnamed("how many a page is of", { query: "{ badges { many: total } }" }),
  misnamed("the records of a page", { query: "{ badges { all: items { code } } }" }),
  misnamed("the type of a record, asked of no type", routed("kind: __typename", [badge("B-1")])),
  misnamed("the schema twice", { query: "{ a: _service { sdl } b: _service { sdl } }" }),
  misnamed("the schema twice, in a fragment", {
    query: "{ ...S } fragment S on Query { a: _service { sdl } b: _service { sdl } }",
  }),
  misnamed("the text of the schema", { query: "{ _service { text: sdl } }" }),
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

const fields = Array.from(
  { length: 150 },
  (_, at) => `e${at}: _entities(representations: $r) { __typename }`,
).join(" ");
const wide = Object.fromEntries(Array.from({ length: 7_000 }, (_, at) => [`k${at}`, 1]));
// The key first and the type last, so that what looks for either from one end goes
// through every name for the other.
const written = `{code:"B-1" ${Array.from({ length: 1_150 }, (_, at) => `a${at.toString(36)}:1`).join(" ")} __typename:"Badge"}`;

/**
 * What is refused at once, however its representations and the fields that take
 * them are multiplied: each is as much work as a document and a body have room to
 * ask for, in a way of its own.
 */
export const MULTIPLIED: readonly unknown[] = [
  // As many of them as a body has room for, handed to every field.
  {
    query: `query ($r: [_Any!]!) { ${fields} }`,
    variables: { r: Array(40_000).fill(1) },
  },
  // One with as many names as a body has room for, named as often as a document can.
  {
    query: `query ($a: _Any!) { _entities(representations: [${"$a ".repeat(2_500)}]) { __typename } }`,
    variables: { a: { __typename: "Badge", code: "B-1", ...wide } },
  },
  // The same with a key as long as a body has room for: what is put on record of a
  // key is cut from it, and is not to be cut once for each time it is named.
  {
    query: `query ($a: _Any!) { _entities(representations: [${"$a ".repeat(2_500)}]) { __typename } }`,
    variables: { a: { __typename: "Badge", code: "\u20ac".repeat(31_000) } },
  },
  // A selection on what every one of them is, unfolding, with none of them there:
  // a selection counts for one record where there are none.
  {
    query: `query ($r: [_Any!]!) { _entities(representations: $r) { ...F0 } } ${Array.from({ length: 24 }, (_, at) => `fragment F${at} on _Entity { ...F${at + 1} ...F${at + 1} }`).join(" ")} fragment F24 on _Entity { __typename }`,
    variables: { r: [] },
  },
  // A selection on types none of them is of, unfolding.
  {
    query: `query ($r: [_Any!]!) { _entities(representations: $r) { ...F0 } } ${Array.from({ length: 24 }, (_, at) => `fragment F${at} on Team { ...F${at + 1} ...F${at + 1} }`).join(" ")} fragment F24 on Team { id }`,
    variables: { r: [] },
  },
  // Records inside one another, four to each and ten deep, every one a place of its
  // own in the answer: what the walk keeps the names of is made for each visit.
  {
    query: `{ team(id: "x") { ...F0 } } ${Array.from({ length: 10 }, (_, at) => `fragment F${at} on Team { ${Array.from({ length: 4 }, (_, one) => `n${one}: x${one} { ...F${at + 1} }`).join(" ")} }`).join(" ")} fragment F10 on Team { id }`,
  },
  // One record asked for thirteen hundred fields, eight times over: what it keeps of
  // them is looked in at every visit, and would be this as well if it were copied.
  {
    query: `{ team(id: "x") { ${"...A ".repeat(8)}} } fragment A on Team { ${Array.from({ length: 1_300 }, (_, at) => `x${at.toString(36)}`).join(" ")} }`,
  },
  // One field of one record under seven hundred names, which is refused for that.
  {
    query: `{ team(id: "x") { ${Array.from({ length: 700 }, (_, at) => `a${at}: name`).join(" ")} } }`,
  },
  // Fields of one name nested in themselves, under another name, which is what
  // takes the library longest to hold to the schema.
  { query: `{ team(id: "x") { ${"a:b{a:b{a:b{a:b}}} ".repeat(440)} } }` },
  // A list written in the document, which is read where it stands, under a field
  // with nothing asked of it, in a fragment that is spread thousands of times. Its
  // representations have to count as they are read: nothing below them does.
  {
    query: `{ ...D } fragment A on Query { _entities(representations: [${"{}".repeat(3_800)}]) } ${["B", "C", "D"].map((name, at) => `fragment ${name} on Query { ${`...${"ABC"[at]} `.repeat(17)}}`).join(" ")}`,
  },
  // A variable's default with as many names as a document has room for, which the rest
  // of the document names thousands of times, in a list in a fragment that is spread
  // in another that is spread. It is too few records to be over the count of fields,
  // so the whole document is walked: a default has to be read once, and not once for
  // each time it is named.
  {
    query: `query ($a: _Any! = ${written}) { ...C } fragment A on Query { _entities(representations: [${"$a ".repeat(16)}]) { __typename } } fragment B on Query { ${"...A ".repeat(17)}} fragment C on Query { ${"...B ".repeat(17)}}`,
  },
];

/** A value as large as a body may hold, which a document has room to ask for a thousand times over. */
export const LARGE = "L".repeat(90_000);

const room = 7_700;
const aliases = (from: number, to: number): string =>
  Array.from({ length: to - from }, (_, at) => `n${from + at}:name`).join(" ");
/** How many names that is, with room to spare. */
export const MANY = Math.floor(room / aliases(1_000, 1_001).length / 1.2);

/** One field of one record under as many names as a document has room for, in each way it can be asked for again. */
export const aliased = (id: string, ada: string): readonly unknown[] => {
  const all = aliases(0, MANY);
  const half = Math.floor(MANY / 2);
  const team = [{ __typename: "Team", id }];

  return [
    { query: `{ team(id: "${id}") { ${all} } }` },
    {
      query: `{ team(id: "${id}") { ...A ...B } } fragment A on Team { ${aliases(0, half)} } fragment B on Team { ${aliases(half, MANY)} }`,
    },
    {
      query: `{ team(id: "${id}") { ${Array.from({ length: 300 }, (_, at) => `...{n${at}:name}`).join(" ")} } }`,
    },
    // One field of each: no selection has the same field twice, and the record has.
    {
      query: `{ member(id: "${ada}") { ${Array.from({ length: 180 }, (_, at) => `team { n${at}: name }`).join(" ")} } }`,
    },
    { query: `{ member(id: "${ada}") { team { ${all} } } }` },
    { query: `{ teams { items { ${all} } } }` },
    routed(`... on Team { ${all} }`, team),
    routed(Array.from({ length: 200 }, (_, at) => `... on Team { n${at}: name }`).join(" "), team),
    // As many records of one key, which is one record read once.
    routed("... on Team { a: name b: name }", repeated(200, { __typename: "Team", id })),
  ];
};

/** A page of records in each of ten lists, one field of each record under this name. */
export const pageUnder = (name: string): unknown => ({
  query: `{ ${Array.from({ length: 10 }, (_, at) => `l${at}: badges(limit: 200) { ...P }`).join(" ")} } fragment P on BadgePage { items { ${name}: code } }`,
});
