import { MAX_BODY_BYTES, MAX_DOCUMENT, MAX_KEY } from "../../golden-api/linked/src/graphql/graph";

// What the two GraphQL services over the linked project are both asked
// (`graphql.test.ts`), each request beside the status it is due. What it is
// answered besides is not written here: the TypeScript service says it, whose
// own tests hold it to that (`examples/golden-api/src/graphql*.test.ts`), and
// the Rust one is held to the TypeScript one to the character.
//
// `<core>` and the like stand for the key a server minted for a record of the
// spec's own, which each server has another of. All are as long as each other,
// so a place in a document is the same place for both.

export type Request = Readonly<{
  /** What it is, for whoever reads that the two differ on it. */
  said: string;
  /** The body, as the text it is sent as. */
  body: string;
  /** The status the TypeScript service answers it with. */
  due: number;
  /**
   * Where the Rust service says the first thing wrong is, as line and column,
   * for a document it says it of in another place: see `placed`.
   */
  at?: readonly [line: number, column: number];
}>;

/** What goes beside a query in a request's body. */
type Beside = Readonly<{ variables?: unknown; operationName?: unknown; extensions?: unknown }>;

const query = (due: number, document: string, beside: Beside = {}): Request => ({
  said: document.length > 160 ? `${document.slice(0, 160)}...` : document,
  body: JSON.stringify({ query: document, ...beside }),
  due,
});

const body = (due: number, text: string): Request => ({
  said: text.length > 160 ? `${text.slice(0, 160)}...` : text,
  body: text,
  due,
});

/** The same thing of each of several documents. */
const each = (due: number, documents: readonly string[], beside?: Beside): readonly Request[] =>
  documents.map((document) => query(due, document, beside));

/**
 * Documents that both services refuse in the same words with the same status,
 * and that the Rust one says another place of. Its library finds what is wrong
 * in another order, says one place where `graphql` says two, says where a bad
 * number or a bad text starts and not the character in it that is bad, and
 * where a definition starts and not the name in it. Which place is said was
 * not worth a second validator: it is the sender's own document, and a place
 * to start looking. Held here one by one, so that another version of the
 * library that says another place is seen.
 */
const placed = (
  due: number,
  documents: readonly (readonly [document: string, line: number, column: number])[],
): readonly Request[] =>
  documents.map(([document, line, column]) => ({ ...query(due, document), at: [line, column] }));

/** A text inside so many of something: `nest(2, "{a", "}", "b")` is `{a{ab}}`. */
export const nest = (depth: number, open: string, close: string, inside = ""): string =>
  `${open.repeat(depth)}${inside}${close.repeat(depth)}`;

const ADA = `member(id: "<ada>")`;

/** One field of `Query`, so many times over, each under a name of its own. */
const aliased = (many: number, field: string): string =>
  `{ ${Array.from({ length: many }, (_, at) => `a${at}: ${field}`).join(" ")} }`;

/** A member's mentor's mentor, so many fields deep in all. */
const mentors = (depth: number): string =>
  `{ ${ADA} { ${nest(depth - 2, "mentor { ", " }", "id")} } }`;

/** A query that is run, and what it asks answered: 200, whatever was found. */
export const ANSWERED: readonly Request[] = [
  // One record by its key, of each kind of key there is.
  ...each(200, [
    `{ team(id: "<core>") { id name } }`,
    `{ badge(id: "B-1") { code colour } }`,
    `{ badge(id: "B-2") { code colour } }`,
    `{ desk(id: "7") { number floor } }`,
    `{ desk(id: 7) { number floor } }`,
    `{ ${ADA} { id name teamId mentorId badgeCode deskNumber } }`,
  ]),
  // The records its fields point at, each through its own handler, and what
  // a field answers that points at nothing.
  ...each(200, [
    `{ ${ADA} { name team { name } mentor { name } badgeCodeRecord { colour } deskNumberRecord { floor } } }`,
    `{ member(id: "<bob>") { name team { name } mentor { name mentor { name } } badgeCode badgeCodeRecord { colour } deskNumber deskNumberRecord { floor } } }`,
    `{ member(id: "<cyd>") { team { id } mentor { team { id name } mentor { team { name } } } } }`,
  ]),
  // No such record, and a key that could be nobody's: what a handler refuses
  // a key for is its own to say.
  ...each(200, [
    `{ team(id: "00000000-0000-4000-8000-000000000000") { id } }`,
    `{ team(id: "nobody") { id } }`,
    `{ team(id: "") { id } }`,
    `{ team(id: 5) { id } }`,
    `{ badge(id: "b-1") { code } }`,
    `{ badge(id: "") { code } }`,
    `{ badge(id: "a/b") { colour } badge2: badge(id: "a%2Fb") { colour } }`,
    `{ badge(id: " B-1") { code } }`,
    `{ badge(id: "\\u0000") { code } }`,
    `{ badge(id: "x\\u0000y") { code } }`,
    `{ desk(id: "nobody") { number } }`,
    `{ desk(id: "") { number } }`,
    `{ desk(id: 8) { number } }`,
    `{ desk(id: "07") { number } }`,
    `{ desk(id: "7.0") { number } }`,
    `{ desk(id: "+7") { number } }`,
    `{ desk(id: " 7") { number } }`,
    `{ desk(id: "7e0") { number } }`,
    `{ desk(id: -1) { number } }`,
    `{ desk(id: -0) { number } }`,
    `{ desk(id: 9007199254740993) { number } }`,
    `{ desk(id: 99999999999999999999999999) { number } }`,
  ]),
  // One field refused or missing beside others that are answered.
  ...each(200, [
    `{ a: team(id: "<core>") { name } b: team(id: "nobody") { name } c: badge(id: "B-1") { colour } }`,
    `{ b: desk(id: "x") { number } a: desk(id: "y") { number } c: desk(id: "x") { number } }`,
    `{ team(id: "nobody") { id }   team(id: "nobody") { name } }`,
    `{\n  # a comment, \u{1f600}\n  z: team(id: "nobody") { id }\r\n\t, ...on Query { z: team(id: "nobody") { name } } }`,
    `{ a: badge(id: "\u{1f600}") { code } b: desk(id: "\u{1f600}") { number } }`,
  ]),
  // Names, fragments, and the order fields are answered in.
  ...each(200, [
    `{ __typename }`,
    `{ q: __typename ${ADA} { __typename team { __typename } } }`,
    `{ second: badge(id: "B-2") { colour code } first: badge(id: "B-1") { code colour } }`,
    `{ ${ADA} { name } ${ADA} { id } ${ADA} { team { name } } ${ADA} { team { id } } }`,
    `{ ...on Query { ${ADA} { ...on Member { name ...F } } } } fragment F on Member { name team { ...T } id } fragment T on Team { name }`,
    `{ ${ADA} { ...F ...F ...F } } fragment F on Member { name }`,
    `query Q { ${ADA} { name } }`,
    `query { ${ADA} { name } }`,
    `{ ${ADA} { ... { name } } }`,
    `{ badge(id: """B-1""") { code } }`,
    `{ badge(id: """\n    B-1\n  """) { code } }`,
    `{ badge(id: "\\u0042-\\u{31}") { code } }`,
    `\u{feff}{ badge(id: "B-1") { code } }`,
    `{ badge(id: "B-1") { code } } # the end`,
    `{badge(id:"B-1"){code}}`,
    `,,,{,badge,(,id,:,"B-1",),{,code,},},`,
    `{ badge(id: "B-1") { code, colour, } }`,
    `{ c , : badge(id: "B-1") { code } ... , on Query { __typename } }`,
  ]),
  // What a selection is told of whether it is run.
  ...each(200, [
    `{ ${ADA} { id @skip(if: true) name @include(if: true) } }`,
    `{ ${ADA} @skip(if: true) { id } __typename }`,
    `{ ${ADA} @include(if: false) { id } }`,
    `{ ... @include(if: false) { ${ADA} { id } } __typename }`,
    `{ ...F @skip(if: true) } fragment F on Query { __typename }`,
    `{ ${ADA} { id @include(if: true) @skip(if: true) } }`,
    `{ ${ADA} { team @skip(if: true) { name } } }`,
  ]),
  query(200, `query ($id: ID!) { member(id: $id) { name } }`, { variables: { id: "<ada>" } }),
  query(200, `query ($id: ID!) { desk(id: $id) { floor } }`, { variables: { id: 7 } }),
  query(200, `query ($id: ID!) { desk(id: $id) { floor } }`, { variables: { id: -0.5e1 } }),
  body(200, `{"query":"query ($id: ID!) { desk(id: $id) { floor } }","variables":{"id":7.0}}`),
  body(200, `{"query":"query ($id: ID!) { desk(id: $id) { floor } }","variables":{"id":1e21}}`),
  body(200, `{"query":"query ($id: ID!) { desk(id: $id) { floor } }","variables":{"id":-0}}`),
  query(200, `query ($id: ID = "B-1") { badge(id: $id) { code } }`),
  query(200, `query ($id: ID = 7) { desk(id: $id) { floor } }`),
  query(200, `query ($id: ID! = "B-1") { badge(id: $id) { code } }`, { variables: { id: "B-2" } }),
  query(200, `query ($id: ID!) { badge(id: $id) { code } }`, {
    variables: { id: "B-1", nobody: "declared this" },
  }),
  query(200, `query ($in: Boolean!) { ${ADA} { id @include(if: $in) name } }`, {
    variables: { in: false },
  }),
  query(200, `query ($in: Boolean = true) { ${ADA} { id @include(if: $in) name } }`),
  // Left out of the run, and so what it would have been handed is not read.
  query(
    200,
    `query ($i: ID = "x", $out: Boolean!) { team(id: $i) @skip(if: $out) { id } __typename }`,
    {
      variables: { i: null, out: true },
    },
  ),
  query(
    200,
    `query ($i: ID = "x", $in: Boolean!) { ...T @include(if: $in) __typename } fragment T on Query { team(id: $i) { id } }`,
    { variables: { i: null, in: false } },
  ),
  query(200, `query A { __typename } query B { badge(id: "B-1") { code } }`, {
    operationName: "B",
  }),
  query(
    200,
    `query One { __typename } query Other ($i: ID!) { ...T } fragment T on Query { team(id: $i) { name } }`,
    { operationName: "One" },
  ),
  query(200, `{ __typename }`, { variables: null, operationName: null, extensions: { any: [1] } }),
  // As long as a key may be, and longer: the handler is asked by no more of it
  // than a route could be sent, and says it names nothing.
  query(200, `query ($i: ID!) { badge(id: $i) { code } }`, {
    variables: { i: "k".repeat(MAX_KEY) },
  }),
  query(200, `query ($i: ID!) { badge(id: $i) { code } }`, {
    variables: { i: "k".repeat(MAX_KEY + 1) },
  }),
  query(200, `query ($i: ID!) { team(id: $i) { id } }`, { variables: { i: "k".repeat(90_000) } }),
  // Up to each limit, and no further.
  query(200, `{ __typename }`.padEnd(MAX_DOCUMENT, " ")),
  query(200, mentors(12)),
  query(200, aliased(201, `team(id: "nobody") { id }`)),
  query(200, `{ ${nest(12, "... { ", " }", "__typename")} }`),
  query(200, `{ ${ADA} { ${"id ".repeat(400)} } }`),
  body(
    200,
    ((text) => text.replace(`"pad":""`, `"pad":"${"x".repeat(MAX_BODY_BYTES - text.length)}"`))(
      JSON.stringify({ query: "{ __typename }", extensions: { pad: "" } }),
    ),
  ),
  body(200, `\u{feff}{"query":"{ __typename }"}`),
  body(200, ` \n{"query":"{ __typename }"}\r\n\t`),
  body(200, `{"query":"{ x","query":"{ __typename }"}`),
];

/** A body that is no request. */
export const NO_REQUEST: readonly Request[] = [
  body(400, ``),
  body(400, `{"query": `),
  body(400, `{"query": "{ __typename }"} and more`),
  body(400, `query=%7B__typename%7D`),
  body(400, `{'query': '{ __typename }'}`),
  body(413, JSON.stringify({ query: "{ __typename }", variables: { pad: "x".repeat(102_400) } })),
  ...[
    `null`,
    `1`,
    `"{ __typename }"`,
    `true`,
    `[]`,
    `[{"query":"{ __typename }"},{"query":"{ __typename }"}]`,
    `{}`,
    `{"query":null}`,
    `{"query":5}`,
    `{"query":["{ __typename }"]}`,
    `{"query":""}`.replace(`""`, `{}`),
    `{"query":"{ __typename }","variable":{}}`,
    `{"query":"{ __typename }","variables":[1]}`,
    `{"query":"{ __typename }","variables":"x"}`,
    `{"query":"{ __typename }","variables":0}`,
    `{"query":"{ __typename }","operationName":1}`,
    `{"query":"{ __typename }","operationName":{}}`,
    // Everything that is wrong with it, in one answer.
    `{"id":1,"operationName":1,"variables":1,"query":1,"10":0,"2":0,"01":0,"b":0,"a":0,"-1":0}`,
    `{"4294967295":0,"4294967294":0,"x.y":0,"":0,"__proto__":{"query":"{ __typename }"}}`,
    // More names than are said back.
    `{${Array.from({ length: 8 }, (_, at) => `"n${at}":0`).join(",")}}`,
    `{${Array.from({ length: 9 }, (_, at) => `"n${at}":0`).join(",")}}`,
    `{"query":"{ __typename }",${Array.from({ length: 5_000 }, (_, at) => `"n${at}":0`).join(",")}}`,
  ].map((text) => body(422, text)),
];

/** Text that is not a GraphQL document, and is refused with where it stops being one. */
export const NO_DOCUMENT: readonly Request[] = [
  ...placed(400, [
    [`{ badge(id: "B-1) { code } }`, 1, 13],
    [`{ badge(id: "B-1\n") { code } }`, 1, 13],
    [`{ badge(id: "\r\nB-1") { code } }`, 1, 13],
    [`{ badge(id: """B-1) { code } }`, 1, 13],
    [`{ badge(id: "\\q") { code } }`, 1, 13],
    [`{ badge(id: "\\u00") { code } }`, 1, 13],
    [`{ badge(id: 01) { code } }`, 1, 13],
    [`{ badge(id: 1.) { code } }`, 1, 13],
    [`{ badge(id: 1a) { code } }`, 1, 13],
  ]),
  ...each(400, [
    // A line break straight after the quote, which the library lets by.
    `{ badge(id: "\n") { code } }`,
    `{ badge(id: "\rB-1") { code } }`,
    `query ($id: ID = "\n") { badge(id: $id) { code } }`,
    ``,
    ` `,
    `# nothing`,
    `{`,
    `}`,
    `{ }`,
    `{ __typename`,
    `{ badge(id: "B-1") { code }`,
    `{ badge(id: "B-1") { code } } }`,
    `{ badge() { code } }`,
    `{ badge(id: "B-1") { } }`,
    `{ badge(id: .5) { code } }`,
    `{ badge(id: $) { code } }`,
    `{ badge(id: 'B-1') { code } }`,
    `{ badge(id: "B-1") { code } } ?`,
    `{ ? }`,
    `{ badge(id: [1, 2) { code } }`,
    `{ badge(id: {a: 1) { code } }`,
    `{ ... on { __typename } }`,
    `{ ...on }`,
    `{ .. on Query { __typename } }`,
    `query Q( { __typename }`,
    `query () { __typename }`,
    `query ($id) { __typename }`,
    `query ($id: ) { __typename }`,
    `query ($id: ID = ) { __typename }`,
    `query ($id: ID = $other) { __typename }`,
    `query ($id: [ID) { __typename }`,
    `fragment on on Query { __typename } { ...on }`,
    `fragment F { __typename } { ...F }`,
    `fragment F on Query { ...F`,
    `nonsense`,
    `nonsense { __typename }`,
    `{ __typename } nonsense`,
    `{ badge(id: "B-1") @ { code } }`,
    `\n\n  {\r\n badge(id: "B-1") { code }\r\r\n`,
    `{ badge(id: "\u{1f600}\u{1f600}") { code } } ]`,
    // An argument, or a field of an object, that is given no value. The Rust
    // library reads each of these as a document without it: the first two would
    // come to be \`{ badge { code } }\` and a key alone.
    `{ badge(id) { code } }`,
    `{ badge(id: "B-1", also) { code } }`,
    `{ badge(also, id: "B-1") { code } }`,
    `{ badge(id: "B-1" also) { code } }`,
    `{ badge(id "B-1") { code } }`,
    `{ badge(id:) { code } }`,
    `{ badge(id: ) { code } }`,
    `{ badge(id: "B-1", also:) { code } }`,
    `{ badge(id: {a}) { code } }`,
    `{ badge(id: {a: 1, b}) { code } }`,
    `{ badge(id: [{a: {b}}]) { code } }`,
    `{ __typename @include(if) }`,
    `{ __typename @skip(if: true, unless) }`,
    `{ ... @include(if) { __typename } }`,
    `{ ...F @include(if) } fragment F on Query { __typename }`,
    `query ($a: ID = {b}) { __typename }`,
    `query Q @include(if) { __typename }`,
    `{ __typename } fragment F on Query { badge(id) { code } }`,
    `{ __typename } fragment F on Query @include(if) { __typename }`,
    `{ badge(id # and nothing\n ) { code } }`,
  ]),
];

/** A document that is GraphQL and is not one the schema can answer. */
export const NO_FIT: readonly Request[] = [
  ...placed(422, [
    [`{ badge(id: "B-1", id: "B-2") { code } }`, 1, 20],
    [`{ badge(id: "B-1") { code { text } } }`, 1, 22],
    [`{ badge(id: $id) { code } }`, 1, 13],
    [`{ ...F }`, 1, 3],
    [`{ ...F } fragment F on ID { id }`, 1, 3],
    [`{ ...F } fragment F on Query { __typename ...F }`, 1, 10],
    [`{ ...F } fragment F on Query { ...G } fragment G on Query { __typename ...F }`, 1, 10],
    [`{ ...F } fragment F on Query { __typename } fragment F on Query { __typename }`, 1, 54],
    [`{ a: badge(id: "B-1") { code } a: badge(id: "B-2") { code } }`, 1, 32],
    [`{ a: badge(id: "B-1") { code } a: desk(id: "7") { number } }`, 1, 32],
    [`{ __typename @skip(if: true) @skip(if: false) }`, 1, 30],
    [`{ __typename @include(if: $v) }`, 1, 27],
    [`query ($v: Nothing) { __typename }`, 1, 8],
    [`query ($v: Team) { __typename }`, 1, 8],
    [`query ($v: ID, $v: ID) { badge(id: $v) { code } }`, 1, 16],
    [`query ($v: ID) { badge(id: $v) { code } }`, 1, 28],
    [`query ($v: String!) { badge(id: $v) { code } }`, 1, 33],
    [`query ($v: [ID!]!) { badge(id: $v) { code } }`, 1, 32],
    [`query ($v: Boolean) { __typename @include(if: $v) }`, 1, 47],
    [`query A { __typename } fragment F on Query { __schema { __typename } }`, 1, 24],
  ]),

  ...each(422, [
    // A name the schema does not have, or one that is wanted and not there.
    `{ nobody }`,
    `{ badge }`,
    `{ badge { code } }`,
    `{ badge(id: "B-1") }`,
    `{ badge(id: "B-1") { nam } }`,
    `{ badge(idd: "B-1") { code } }`,
    `{ badge(id: "B-1", also: 1) { code } }`,
    `{ ${ADA} { team } }`,
    `{ ${ADA} { etag } }`,
    `{ ${ADA} { constructor } }`,
    `{ ${ADA} { __proto__ { x } } }`,
    `{ teams { total } }`,
    // A value that is not one of its argument's.
    `{ badge(id: null) { code } }`,
    `{ badge(id: true) { code } }`,
    `{ badge(id: 1.5) { code } }`,
    `{ badge(id: B) { code } }`,
    `{ badge(id: ["B-1"]) { code } }`,
    `{ badge(id: {}) { code } }`,
    // Fragments: none of the name, one of a type it is not of, one nobody
    // spreads, one of a type there is not, one inside itself.
    `{ __typename } fragment F on Query { __typename }`,
    `{ ...F } fragment F on Team { id }`,
    `{ ...F } fragment F on Nothing { id }`,
    `{ ... on Team { id } }`,
    `{ ... on Nothing { id } }`,
    // Two fields that would be answered under one name.
    // What a directive is told, and one there is not.
    `{ __typename @include }`,
    `{ __typename @include(if: 5) }`,
    `{ __typename @include(if: null) }`,
    `{ __typename @include(unless: true) }`,
    `{ __typename @nothing }`,
    `{ __typename @deprecated }`,
    `{ __typename @defer }`,
    `{ ... @defer { __typename } }`,
    `query @include(if: true) { __typename }`,
    // Variables, as they are declared.
    `query ($v: ID) { __typename }`,
    `query ($v: ID! = 1.5) { badge(id: $v) { code } }`,
    `query ($v: ID! = null) { badge(id: $v) { code } }`,
    // Two of one name, or one that stands beside others and has none.
    `query A { __typename } query A { __typename }`,
    // Definitions that are no query's.
    `{ __typename } type Team { id: ID }`,
    `{ __typename } schema { query: Query }`,
    `{ __typename } extend type Team { also: ID }`,
    `{ __typename } directive @also on FIELD`,
    `{ __typename } scalar Also`,
    `{ __typename } type Query { __schema: ID }`,
    // Where, in the units and lines the language counts.
    `{\n  __typename\r\n  # \u{1f600}\r  nobody }`,
    `{ a: badge(id: "\u{1f600}\u{1f600}") { nobody } }`,
  ]),
  query(422, `query A { __typename } query B { __schema { __typename } }`, { operationName: "A" }),
  query(422, `query A { __typename } query B { nobody }`, { operationName: "A" }),
];

/** One that is refused before it is held to the schema. */
export const NO_RUN: readonly Request[] = [
  ...each(422, [
    // Nothing here is changed, and nothing followed.
    `mutation { deleteTeam(id: "<core>") { id } }`,
    `mutation { __typename }`,
    `mutation M { nobody }`,
    `subscription { teams { total } }`,
    `subscription { __typename }`,
    // The operation there is to run.
    `fragment F on Team { id }`,
    `type Team { id: ID }`,
    `query A { __typename } query B { __typename }`,
    `{ __typename } { __typename }`,
    `{ __typename } query B { __typename }`,
    // The schema, asked about itself.
    `{ __schema { types { name } } }`,
    `{ __type(name: "Team") { fields { name } } }`,
    `{ s: __schema { queryType { name } } }`,
    `{ ...S } fragment S on Query { __schema { queryType { name } } }`,
    `{ ... { ... on Query { __type(name: "Team") { name } } } }`,
    // One past each limit.
    mentors(13),
    `{ ${nest(13, "... { ", " }", "__typename")} }`,
    aliased(202, `team(id: "nobody") { id }`),
    `{ ${Array.from({ length: 101 }, (_, at) => `a${at}: member(id: "x") { team { id } }`).join(" ")} }`,
    `{ __typename }`.padEnd(MAX_DOCUMENT + 1, " "),
    `{`.repeat(MAX_DOCUMENT + 1),
    // Another name, below Query.
    `{ ${ADA} { n: name } }`,
    `{ ${ADA} { team { __typename t: __typename } } }`,
    `{ ...F } fragment F on Query { ${ADA} { name: name } }`,
    // Which of two things wrong is said.
    `{ __schema { a: b { c } } ${ADA} { n: name } }`,
    `{ nobody { a: b } }`,
    `{ __schema ${nest(13, "a { ", " }", "a")} }`,
    // Fragments that unfold to more fields than could ever be counted: a walk
    // that did not stop at the limit would not come back.
    `{ ...F0 } ${Array.from({ length: 60 }, (_, at) => `fragment F${at} on Query { ...F${at + 1} ...F${at + 1} }`).join(" ")} fragment F60 on Query { __typename }`,
  ]),
  query(422, `query A { __typename } query B { __typename }`, { operationName: "C" }),
  query(422, `query A { __typename }`, { operationName: "" }),
  query(422, `{ __typename }`, { operationName: "A" }),
  query(422, `query A { __typename } query A { __typename }`, { operationName: "A" }),
  query(422, `query A { __typename } mutation B { __typename }`, { operationName: "B" }),
  query(422, `query A { __typename } subscription B { __typename }`, { operationName: "B" }),
];

const ONE = `query ($v: ID!) { team(id: $v) { id } }`;

/** A query whose variables hold what it cannot be run with. */
export const NO_VALUE: readonly Request[] = [
  query(422, ONE),
  ...[null, true, 1.5, [], ["x"], {}, { id: "x" }, [[[[]]]]].map((v) =>
    query(422, ONE, { variables: { v } }),
  ),
  ...["x", 1, [], {}, null].map((v) =>
    query(422, `query ($v: Boolean!) { __typename @skip(if: $v) }`, { variables: { v } }),
  ),
  body(422, `{"query":${JSON.stringify(ONE)},"variables":{"v":${nest(100, "[", "]")}}}`),
  body(422, `{"query":"query ($toString: ID!) { team(id: $toString) { id } }","variables":{}}`),
  body(
    422,
    `{"query":"query ($__proto__: ID!, $constructor: ID!) { a: team(id: $__proto__) { id } b: team(id: $constructor) { id } }","variables":{"__proto__":{"x":1},"constructor":null}}`,
  ),
  // The first of several that do not fit is the one told of.
  query(
    422,
    `query ($a: ID!, $b: ID!, $c: Boolean!) { a: team(id: $a) { id } b: team(id: $b) { id @include(if: $c) } }`,
    { variables: { a: "x", b: [], c: 1 } },
  ),
  // One that may hold nothing and has a default may stand where a value is
  // needed. Sent as null, it holds nothing there after all.
  ...(
    [
      [`query ($i: ID = "x") { team(id: $i) { id } }`, { i: null }],
      [`query ($i: ID = "x") { badge(id: "B-1") { code } team(id: $i) { id } }`, { i: null }],
      [`query ($b: Boolean = true) { __typename @include(if: $b) }`, { b: null }],
      [`query ($b: Boolean = true) { ${ADA} { name @skip(if: $b) } }`, { b: null }],
      [`query ($b: Boolean = true) { ... @include(if: $b) { __typename } }`, { b: null }],
      [
        `query ($b: Boolean = true) { ...T @skip(if: $b) } fragment T on Query { __typename }`,
        { b: null },
      ],
      [
        `query ($i: ID = "x") { ...A } fragment A on Query { ...B } fragment B on Query { __typename team(id: $i) { id } }`,
        { i: null },
      ],
      [
        `query ($b: Boolean = true) { ${ADA} { team { ...S } } } fragment S on Team { name @include(if: $b) }`,
        { b: null },
      ],
    ] as const
  ).map(([document, variables]) => query(422, document, { variables })),
];

/** A request the two services answer with another status, and the Rust one's reason to. */
export type Apart = Readonly<{ said: string; body: string; typescript: number; rust: number }>;

const apart = (
  said: string,
  typescript: number,
  rust: number,
  document: string,
  beside: Beside = {},
): Apart => ({ said, body: JSON.stringify({ query: document, ...beside }), typescript, rust });

/** So many fragments, each spreading the next, and the last a field. */
const chain = (many: number): string =>
  `{ ...f0 } ${Array.from({ length: many }, (_, at) => `fragment f${at} on Query { ${at === many - 1 ? "__typename" : `...f${at + 1}`} }`).join(" ")}`;

/** What only one of the two services answers, or refuses with another status. None is run by Rust and refused by TypeScript but the last two. */
export const APART: readonly Apart[] = [
  // The Rust parser takes a description before a definition of a schema and
  // before no other, and before no variable. The language has had them since
  // September 2025.
  apart("a description before a query", 200, 400, `"what it is for" query Q { __typename }`),
  apart(
    "a description before a fragment",
    200,
    400,
    `{ ...F } "what it is for" fragment F on Query { __typename }`,
  ),
  apart(
    "a description before a variable",
    200,
    400,
    `query ("which" $id: ID!) { badge(id: $id) { code } }`,
    { variables: { id: "B-1" } },
  ),
  // It takes a schema definition with nothing in it, which then does not fit.
  apart("a schema with nothing in it", 400, 422, `{ __typename } schema`),
  apart("a schema's root with no type", 400, 422, `{ __typename } schema { query: }`),
  // It holds a document to the schema a call deeper for each selection inside
  // another and each fragment inside another, and stops at a depth of its own.
  // No query that is run is so deep: this is of what stands beside one, and
  // of fragments that spread one another with no field between them.
  apart(
    "a selection 150 deep in an operation that is not the one run",
    200,
    422,
    `query A { __typename } query B { ${ADA} { ${nest(150, "mentor { ", " }", "id")} } }`,
    { operationName: "A" },
  ),
  apart("150 fragments in a chain", 200, 422, chain(150)),
  // What is nested over 200 deep is cut out before the document is parsed,
  // since a stack that runs out ends the process in Rust. TypeScript refuses
  // the first for the variable, and runs out of stack over the second, which
  // it says is no document.
  apart(
    "a list type 300 deep",
    422,
    400,
    `query ($v: ${nest(300, "[", "]", "ID")}) { __typename }`,
  ),
  apart("a list 3,500 deep", 400, 422, `{ badge(id: ${nest(3_500, "[", "]")}) { code } }`),
  // `serde_json` takes no JSON nested over 128 deep, no half of a surrogate
  // pair and no number past the largest there is, in a body of any route.
  {
    said: "a variable nested 200 deep",
    body: `{"query":"query ($v: ID!) { team(id: $v) { id } }","variables":{"v":${nest(200, "[", "]")}}}`,
    typescript: 422,
    rust: 400,
  },
  {
    said: "half of a surrogate pair",
    body: `{"query":"{ __typename }","extensions":"\\ud83d"}`,
    typescript: 200,
    rust: 400,
  },
  {
    said: "a number past the largest there is",
    body: `{"query":"{ __typename }","extensions":1e999}`,
    typescript: 200,
    rust: 400,
  },
  // `graphql` compares two fields of one name with every other, and gives up
  // on a document that is much work: it refuses these. The Rust library groups
  // them first, and is done with either in a moment.
  apart("one field 2,600 times over", 422, 200, `{ ${ADA} { ${"id ".repeat(2_600)} } }`),
  apart("__typename 725 times over", 422, 200, `{ ${"__typename ".repeat(725)} }`),
];
