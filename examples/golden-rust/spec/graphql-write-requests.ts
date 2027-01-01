import { MAX_CALLS, MAX_KEY, MAX_MATCH, MAX_WRITES } from "../typescript/graphql/guarded/graph";
import { nest } from "./graphql-requests";

// What the two GraphQL services over the guarded project are both asked to
// write (`graphql-writes.test.ts`), in this order, each over what the ones
// before it left. Beside each is the status it is due, and whether it changes
// what is stored when it is asked by somebody who may do all of it: so two
// services that wrote where neither should have are seen, and two that say they
// wrote and did not.
//
// `<core>` and the like stand for a key a server minted. `<etag:/desks/7>`
// stands for the version the record at that address has as the request is sent.

export type Write = Readonly<{
  /** What it is, for whoever reads that the two differ on it. */
  said: string;
  /** The body, as the text it is sent as. */
  body: string;
  /** The status both services answer it with. */
  due: number;
  /** Whether what is stored is another thing after it than before it. */
  changes: boolean;
}>;

type Beside = Readonly<{ variables?: unknown; operationName?: unknown }>;

const asked =
  (due: number, changes: boolean) =>
  (document: string, variables?: unknown, beside: Beside = {}): Write => ({
    said: `${document.slice(0, 200)} ${JSON.stringify(variables ?? null).slice(0, 80)}`,
    body: JSON.stringify({
      query: document,
      ...(variables === undefined ? {} : { variables }),
      ...beside,
    }),
    due,
    changes,
  });

/** Answered 200, and stored. */
const writes = asked(200, true);
/** Answered 200, with what was asked for refused, or missing, or as it was before. */
const leaves = asked(200, false);
/** Refused whole. */
const refused = asked(422, false);

const LINE = `{ sku: "ABC-1", quantity: 2 }`;
const ORDER = `customer: { name: "Ada", email: "ada@example.com" }, currency: EUR, placedAt: "2026-12-24T10:00:00Z", express: true`;
const SENT_ORDER = {
  customer: { name: "Ada", email: "ada@example.com" },
  currency: "EUR",
  placedAt: "2026-12-24T10:00:00Z",
  express: true,
  lines: [{ sku: "ABC-1", quantity: 2 }],
};
const PRODUCT = { sku: "NEW-1", name: "New", price: 12.5, status: "live", tags: ["a", "b"] };
const WHOLE_ORDER = `customer { name email website } currency priority placedAt deliverBy express discount notes reference lines { sku quantity giftWrap }`;
const WHOLE_PRODUCT = `sku name price stock status tags releasedOn`;
const NONE = "00000000-0000-4000-8000-000000000001";

/** Every write there is of every kind of record, and a version where one is named. */
export const PLAIN: readonly Write[] = [
  writes(`mutation { createTeam(input: { name: "Made" }) { id name etag } }`),
  writes(`mutation { replaceTeam(id: "<core>", input: { name: "Whole" }) { id name etag } }`),
  writes(`mutation { reviseTeam(id: "<core>", input: { name: "Part" }) { name } }`),
  writes(`mutation { createBadge(input: { code: "N-1", colour: "green" }) { code colour etag } }`),
  writes(`mutation { replaceBadge(id: "N-1", input: { code: "N-1" }) { code colour } }`),
  writes(`mutation { reviseBadge(id: "N-1", input: { colour: "blue" }) { code colour } }`),
  writes(`mutation { deleteBadge(id: "N-1") }`),
  leaves(`mutation { deleteBadge(id: "N-1") }`),
  writes(`mutation { createDesk(input: { number: 99, floor: 3 }) { number floor } }`),
  writes(`mutation { replaceDesk(id: 99, input: { number: 99 }) { number floor } }`),
  writes(`mutation { reviseDesk(id: "99", input: { floor: -4 }) { number floor } }`),
  writes(`mutation ($i: ID!) { deleteDesk(id: $i) }`, { i: 99 }),
  writes(
    `mutation { createMember(input: { name: "Dot", teamId: "<core>", mentorId: "<ada>", badgeCode: "B-2", deskNumber: 20 }) { name team { name etag } mentor { name etag } badgeCodeRecord { code etag } deskNumberRecord { number floor } } }`,
  ),
  writes(
    `mutation { reviseMember(id: "<bob>", input: { mentorId: null }) { name mentorId mentor { name } } }`,
  ),
  writes(
    `mutation { createOrder(input: { ${ORDER}, lines: [${LINE}, { sku: "DEF-2", quantity: 1e0, giftWrap: true }], priority: 2, deliverBy: "2027-01-02", discount: 0.5, notes: "\\u00e9\\n\\"q\\"", reference: "" }) { ${WHOLE_ORDER} etag } }`,
  ),
  writes(`mutation ($o: OrderInput!) { createOrder(input: $o) { ${WHOLE_ORDER} } }`, {
    o: { ...SENT_ORDER, notes: "\u{1f600} \u{e9}", discount: 12.5, deliverBy: null },
  }),
  // One value where a list is taken is a list of it, in the text and in a variable.
  writes(`mutation { createOrder(input: { ${ORDER}, lines: ${LINE} }) { lines { sku } } }`),
  writes(`mutation ($o: OrderInput!) { createOrder(input: $o) { lines { sku quantity } } }`, {
    o: { ...SENT_ORDER, lines: { sku: "ONE-1", quantity: 1 } },
  }),
  writes(
    `mutation ($n: String!, $l: [OrderLineInput!]!, $at: DateTime!) { createOrder(input: { customer: { name: $n, email: "a@example.com" }, currency: USD, placedAt: $at, express: false, lines: $l }) { ${WHOLE_ORDER} } }`,
    { n: "Bo", l: [{ sku: "ABC-9", quantity: 3 }], at: "2026-12-24T23:30:00.5Z" },
  ),
  writes(
    `mutation ($p: ProductInput!) { createProduct(input: $p) { ${WHOLE_PRODUCT} createdAt updatedAt } }`,
    { p: PRODUCT },
  ),
  writes(
    `mutation { createProduct(input: { sku: "NEW-2", name: "Two", price: 7.0, stock: 0, status: draft, tags: [] , releasedOn: "2026-02-28" }) { ${WHOLE_PRODUCT} } }`,
  ),
  writes(`mutation { reviseProduct(id: "NEW-2", input: { tags: "alone" }) { tags } }`),
  writes(
    `mutation ($t: String!) { reviseProduct(id: "NEW-2", input: { tags: ["x", $t, $t] }) { tags } }`,
    { t: "y" },
  ),
  writes(`mutation { deleteProduct(id: "NEW-2") }`),
  writes(
    `mutation ($o: OddityInput!) { createOddity(input: $o) { type path ratio level codes matrix maybe flag retries label weight active mode pair others } }`,
    {
      o: {
        type: "in-progress",
        path: "p",
        ratio: 0.25,
        level: 1.5,
        codes: ["a", "b"],
        matrix: [[1, 2], [3]],
        maybe: null,
        flag: true,
      },
    },
  ),
  writes(
    `mutation ($m: [[Float!]!]!) { createOddity(input: { type: "done", path: "q", ratio: 0.5, level: 1, codes: a, matrix: $m, maybe: "8D3F2C1A-5B6E-4F7A-8C9D-0E1F2A3B4C5D", flag: false, retries: null }) { codes matrix maybe retries } }`,
    { m: [[7.0, 0]] },
  ),
  writes(
    `mutation { createOddity(input: { type: "done", path: "r", ratio: 0.5, level: 1, codes: [], matrix: 4, maybe: null, flag: false }) { matrix } }`,
  ),
];

/** A write held to a version: written over the one it names and over no other. */
export const HELD: readonly Write[] = [
  writes(
    `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 70 }, ifMatch: $v) { floor etag } }`,
    { v: "<etag:/desks/7>" },
  ),
  leaves(
    `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 71 }, ifMatch: $v) { floor } }`,
    { v: "<etag:/desks/30>" },
  ),
  ...[`"0123456789abcdef"`, "", "nothing", `W/"0123456789abcdef"`, " ", `"a", "b"`].flatMap((v) => [
    leaves(
      `mutation ($v: String) { replaceDesk(id: 7, input: { number: 7 }, ifMatch: $v) { floor } }`,
      { v },
    ),
    leaves(`mutation ($v: String) { deleteDesk(id: 30, ifMatch: $v) }`, { v }),
  ]),
  // Any version there is, as the routes take it, and none that is named.
  writes(`mutation { reviseDesk(id: 7, input: { floor: 72 }, ifMatch: "*") { floor } }`),
  writes(`mutation { reviseDesk(id: 7, input: { floor: 73 }, ifMatch: null) { floor } }`),
  writes(
    `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 74 }, ifMatch: $v) { floor } }`,
  ),
  writes(
    `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 75 }, ifMatch: $v) { floor } }`,
    { v: null },
  ),
  leaves(`mutation { reviseDesk(id: 8, input: { floor: 1 }, ifMatch: "*") { floor } }`),
  // Read as naming no version at all, and not as the one it begins with.
  leaves(
    `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 76 }, ifMatch: $v) { floor } }`,
    { v: `<etag:/desks/7>, "${"x".repeat(MAX_MATCH)}"` },
  ),
  // Twice over one record in one request: the second names what the first wrote over.
  writes(
    `mutation ($v: String) { a: reviseDesk(id: 7, input: { floor: 77 }, ifMatch: $v) { floor } b: reviseDesk(id: 7, input: { floor: 78 }, ifMatch: $v) { floor } }`,
    { v: "<etag:/desks/7>" },
  ),
  refused(`mutation { reviseDesk(id: 7, input: { floor: 1 }, ifMatch: 5) { floor } }`),
  refused(
    `mutation ($v: String) { reviseDesk(id: 7, input: { floor: 1 }, ifMatch: $v) { floor } }`,
    { v: ["a"] },
  ),
];

/** What a handler refuses, under the field that asked it, and nothing stored. */
export const REFUSED: readonly Write[] = [
  // One there is already.
  leaves(`mutation { createBadge(input: { code: "B-1", colour: "stolen" }) { code colour } }`),
  leaves(`mutation ($p: ProductInput!) { createProduct(input: $p) { sku } }`, {
    p: { ...PRODUCT, name: "Another" },
  }),
  // What it points at is not there, and one that is pointed at.
  leaves(
    `mutation { createMember(input: { name: "Eve", teamId: "${NONE}", mentorId: null }) { name } }`,
  ),
  leaves(`mutation { reviseMember(id: "<ada>", input: { badgeCode: "none" }) { name } }`),
  leaves(`mutation { deleteTeam(id: "<core>") }`),
  // None of that key, and no key at all.
  leaves(`mutation { replaceTeam(id: "${NONE}", input: { name: "x" }) { id } }`),
  leaves(`mutation { reviseTeam(id: "nothing", input: { name: "x" }) { id } }`),
  leaves(`mutation { deleteDesk(id: "seven") }`),
  leaves(`mutation { deleteBadge(id: "") }`),
  leaves(`mutation { reviseBadge(id: "B-1\\u0000", input: { colour: "x" }) { code } }`),
  // Past what each kind of field may hold.
  leaves(`mutation { createTeam(input: { name: "" }) { name } }`),
  leaves(`mutation { createTeam(input: { name: "a\\u0000b" }) { name } }`),
  ...[
    { stock: -1 },
    { stock: 100_001 },
    { price: -1 },
    { sku: "x" },
    { sku: "lower" },
    { sku: "A".repeat(33) },
    { name: "n".repeat(121) },
    { tags: ["1", "2", "3", "4", "5", "6"] },
    { releasedOn: "2026-02-30" },
    { releasedOn: "" },
  ].map((over) =>
    leaves(`mutation ($p: ProductInput!) { createProduct(input: $p) { sku } }`, {
      p: { ...PRODUCT, sku: "NEW-3", ...over },
    }),
  ),
  ...[
    { priority: 4 },
    { discount: 0 },
    { discount: 100.5 },
    { discount: 0.3 },
    { notes: "n".repeat(1_001) },
    { placedAt: "yesterday" },
    { placedAt: "2026-12-24" },
    { placedAt: "2026-12-24T23:30:00+05:00" },
    { lines: [] },
    { lines: [{ sku: "ABC-1", quantity: 1.5 }] },
    { lines: [{ sku: "ABC-1", quantity: 0 }] },
    { lines: [{ sku: "ABC-1", quantity: 1e300 }] },
    { lines: [{ sku: "ABC-1", quantity: 9_007_199_254_740_993 }] },
    { customer: { name: "", email: "ada@example.com" } },
    { customer: { name: "Ada", email: "nobody" } },
    { customer: { name: "Ada", email: "ada@example.com", website: "nowhere" } },
  ].map((over) =>
    leaves(`mutation ($o: OrderInput!) { createOrder(input: $o) { id } }`, {
      o: { ...SENT_ORDER, ...over },
    }),
  ),
  leaves(
    `mutation { createOrder(input: { ${ORDER}, lines: [${LINE}, { sku: "ABC-1", quantity: 1.5 }, { sku: "x", quantity: 1 }] }) { id } }`,
  ),
  // A null the schema lets by and the record does not take.
  leaves(
    `mutation { createOrder(input: { ${ORDER}, lines: [{ sku: "ABC-1", quantity: 1, giftWrap: null }] }) { id } }`,
  ),
  leaves(`mutation { reviseTeam(id: "<core>", input: { name: null }) { name } }`),
  leaves(`mutation ($n: String) { reviseTeam(id: "<core>", input: { name: $n }) { name } }`, {
    n: null,
  }),
];

/** What the input of a write comes to, and what of it was not sent. */
export const SENT: readonly Write[] = [
  writes(`mutation { reviseBadge(id: "B-1", input: { colour: "kept" }) { colour } }`),
  // A field given a variable that was not sent is a field left out, and is kept.
  leaves(`mutation ($c: String) { reviseBadge(id: "B-1", input: { colour: $c }) { colour } }`),
  leaves(`mutation ($n: String) { reviseTeam(id: "<core>", input: { name: $n }) { name } }`, {}),
  leaves(`mutation { reviseBadge(id: "B-1", input: {}) { colour } }`),
  leaves(`mutation ($b: BadgeChanges!) { reviseBadge(id: "B-1", input: $b) { colour } }`, {
    b: {},
  }),
  // One sent as null is blanked.
  writes(`mutation ($c: String) { reviseBadge(id: "B-1", input: { colour: $c }) { colour } }`, {
    c: null,
  }),
  writes(
    `mutation ($c: String = "said") { reviseBadge(id: "B-1", input: { colour: $c }) { colour } }`,
  ),
  writes(`mutation { reviseBadge(id: "B-1", input: { colour: null }) { colour } }`),
  // Inside a value inside another.
  writes(
    `mutation ($w: String, $g: Boolean) { createOrder(input: { customer: { name: "Cy", email: "cy@example.com", website: $w }, currency: GBP, placedAt: "2026-12-24T10:00:00Z", express: false, lines: [{ sku: "ABC-1", quantity: 1, giftWrap: $g }] }) { customer { website } lines { giftWrap } } }`,
  ),
  // The key a write is of is the one `id` names, whatever the input says.
  writes(
    `mutation { replaceBadge(id: "B-1", input: { code: "B-2", colour: "mine" }) { code colour } }`,
  ),
  writes(`mutation { reviseDesk(id: 30, input: { number: 7, floor: 9 }) { number floor } }`),
  // A number as JavaScript has it, however it was written.
  writes(
    `mutation { reviseProduct(id: "NEW-1", input: { price: 1.50e1, stock: 7 }) { price stock } }`,
  ),
  writes(`mutation ($p: Float) { reviseProduct(id: "NEW-1", input: { price: $p }) { price } }`, {
    p: 3,
  }),
  writes(
    `mutation { reviseProduct(id: "NEW-1", input: { price: 0.1000000000000000055 }) { price } }`,
  ),
  // A key is an ID, which a whole number may be sent as.
  writes(`mutation { createBadge(input: { code: 5 }) { code } }`),
  writes(`mutation ($b: BadgeInput!) { createBadge(input: $b) { code } }`, { b: { code: 6 } }),
  // A whole number past what an Int holds, in a field with no bounds.
  writes(`mutation { reviseDesk(id: 7, input: { floor: 2147483648 }) { number } }`),
  writes(`mutation { reviseDesk(id: 7, input: { floor: 2.0 }) { floor } }`),
  leaves(`mutation { reviseDesk(id: 7, input: { floor: 1.5 }) { number } }`),
  // A block of text, and characters of every size.
  writes(
    `mutation { reviseBadge(id: "B-1", input: { colour: """\n   one\n     two\n   """ }) { colour } }`,
  ),
  writes(
    `mutation { reviseBadge(id: "B-1", input: { colour: "\u{1f600}\\u00e9\\t" }) { colour } }`,
  ),
  // More than a body may be, made of a variable that was sent once.
  leaves(
    `mutation ($t: String!) { createProduct(input: { sku: "BIG-1", name: $t, price: 1, status: live, tags: [$t, $t] }) { sku } }`,
    { t: "x".repeat(40_000) },
  ),
  leaves(
    `mutation ($t: String!) { createProduct(input: { sku: "BIG-1", name: "n", price: 1, status: live, tags: [${"$t ".repeat(1_500)}] }) { sku } }`,
    { t: "x".repeat(50_000) },
  ),
  leaves(
    `mutation ($l: OrderLineInput!) { createOrder(input: { ${ORDER}, lines: [${"$l ".repeat(2_000)}] }) { id } }`,
    { l: { sku: "ABCDEFGHIJ".repeat(9), quantity: 1 } },
  ),
];

/** A body in the very text given: what `JSON.stringify` would write another way, or leave out. */
const raw = (due: number, changes: boolean, document: string, variables: string): Write => ({
  said: `${document} ${variables.slice(0, 160)}`,
  body: `{"query":${JSON.stringify(document)},"variables":${variables}}`,
  due,
  changes,
});

const REVISE_DESK = `mutation ($d: DeskChanges!) { reviseDesk(id: 7, input: $d) { number } }`;
const CREATE_BADGE = `mutation ($b: BadgeInput!) { createBadge(input: $b) { code colour } }`;

/** Defaults, and variables in the very text they are sent as. */
export const TEXTS: readonly Write[] = [
  writes(
    `mutation ($b: BadgeInput! = { code: 77, colour: "d" }) { createBadge(input: $b) { code colour } }`,
  ),
  writes(`mutation ($i: ID! = 77) { deleteBadge(id: $i) }`),
  writes(
    `mutation ($p: ProductInput! = { sku: "DEF-1", name: "D", price: 1.0, status: live, tags: "one" }) { createProduct(input: $p) { price status tags } }`,
  ),
  writes(
    `mutation ($o: OrderInput! = { customer: { name: "Di", email: "di@example.com" }, currency: USD, placedAt: "2026-12-24T10:00:00Z", express: false, lines: { sku: "ABC-1", quantity: 2.0 } }) { createOrder(input: $o) { customer { name } lines { sku quantity } } }`,
  ),
  writes(
    `mutation ($l: [OrderLineInput!]! = { sku: "ABC-2", quantity: 1 }) { createOrder(input: { ${ORDER}, lines: $l }) { lines { sku } } }`,
  ),
  // The largest whole number JavaScript can count to, and past it.
  raw(200, true, REVISE_DESK, `{"d":{"floor":9007199254740991}}`),
  raw(200, false, REVISE_DESK, `{"d":{"floor":9007199254740993}}`),
  raw(200, false, REVISE_DESK, `{"d":{"floor":18446744073709551615}}`),
  raw(200, false, REVISE_DESK, `{"d":{"floor":1e300}}`),
  raw(200, true, REVISE_DESK, `{"d":{"floor":1.2e1}}`),
  raw(200, true, REVISE_DESK, `{"d":{"floor":-0}}`),
  // One name twice: the last is the one that counts.
  raw(200, true, REVISE_DESK, `{"d":{"floor":1,"floor":2}}`),
  // What an object of JavaScript has besides its own.
  raw(422, false, CREATE_BADGE, `{"b":{"code":"P-1","__proto__":{"colour":"x"}}}`),
  raw(422, false, CREATE_BADGE, `{"b":{"code":"P-1","constructor":1}}`),
  raw(422, false, CREATE_BADGE, `{"__proto__":{"b":{"code":"P-1"}}}`),
];

const elevenDesks = (field: (at: number) => string): string =>
  Array.from({ length: MAX_WRITES + 1 }, (_, at) => field(at)).join(" ");

/** Several in one request, and where each is written. */
export const SEVERAL: readonly Write[] = [
  // The second is refused, and the first and the third are kept.
  writes(
    `mutation { a: createBadge(input: { code: "S-1" }) { code } b: createBadge(input: { code: "S-1" }) { code } c: createBadge(input: { code: "S-2" }) { code } }`,
  ),
  // In the order they are written, each over what the one before it left.
  writes(
    `mutation { b: createBadge(input: { code: "S-3", colour: "1" }) { colour } a: reviseBadge(id: "S-3", input: { colour: "2" }) { colour } c: deleteBadge(id: "S-3") d: createBadge(input: { code: "S-3", colour: "3" }) { colour } }`,
  ),
  // What is asked of one is read once it is made, and before the next is.
  writes(
    `mutation { a: reviseTeam(id: "<core>", input: { name: "First" }) { name } b: reviseMember(id: "<ada>", input: { name: "Ada 2" }) { name team { name } } c: reviseTeam(id: "<core>", input: { name: "Second" }) { name } d: reviseMember(id: "<ada>", input: { name: "Ada 3" }) { name team { name } } }`,
  ),
  // As many as there may be.
  writes(
    `mutation { ${Array.from({ length: MAX_WRITES }, (_, at) => `a${at}: createDesk(input: { number: ${200 + at} }) { number }`).join(" ")} }`,
  ),
  // One name twice is one write, with what both ask of it.
  writes(
    `mutation { createBadge(input: { code: "S-4", colour: "one" }) { code } createBadge(input: { code: "S-4", colour: "one" }) { colour } }`,
  ),
  // In fragments, in the order they are first spread, and once.
  writes(
    `mutation { ...F ...F ... { z: deleteBadge(id: "S-4") } } fragment F on Mutation { y: reviseBadge(id: "S-4", input: { colour: "two" }) { ...C } } fragment C on Badge { colour }`,
  ),
  writes(
    `mutation ($no: Boolean!, $yes: Boolean!) { a: createBadge(input: { code: "S-5" }) @skip(if: $yes) { code } b: createBadge(input: { code: "S-6" }) @include(if: $no) { code } c: createBadge(input: { code: "S-7" }) @include(if: $yes) { code @skip(if: $yes) colour } ... @skip(if: $yes) { d: createBadge(input: { code: "S-8" }) { code } } }`,
    { no: false, yes: true },
  ),
  leaves(`mutation { __typename a: __typename }`),
  leaves(`mutation { createBadge(input: { code: "S-9" }) @skip(if: true) { code } }`),
  writes(`mutation { __typename createBadge(input: { code: "S-10" }) { __typename } }`),
  // Only the operation that is named is run.
  writes(
    `query Q { badge(id: "B-1") { code } } mutation M { createBadge(input: { code: "S-11" }) { code } }`,
    undefined,
    { operationName: "M" },
  ),
  leaves(
    `query Q { badge(id: "B-1") { code } } mutation M { createBadge(input: { code: "S-12" }) { code } }`,
    undefined,
    { operationName: "Q" },
  ),
  leaves(
    `mutation M { createBadge(input: { code: "S-12" }) { code } } query Q { badge(id: "S-12") { code } }`,
    undefined,
    { operationName: "Q" },
  ),
  // Several of several resources, some of which a caller may not write.
  writes(
    `mutation { t: createTeam(input: { name: "T" }) { name } b: createBadge(input: { code: "S-13" }) { code } o: createOrder(input: { ${ORDER}, lines: ${LINE} }) { currency } p: reviseProduct(id: "NEW-1", input: { name: "P" }) { name } d: deleteProduct(id: "none") y: deleteOddity(id: "none") }`,
  ),
];

const NOTHING = `input: { code: "R-1", colour: "red" }`;
const MAKE = `createBadge(${NOTHING})`;

/** Refused whole. Each would have written, or have been the second of two that did. */
export const WHOLE: readonly Write[] = [
  // Neither said which, and neither is run.
  refused(`query Q { badge(id: "B-1") { code } } mutation M { ${MAKE} { code } }`),
  refused(`mutation M { ${MAKE} { code } } mutation N { __typename }`, undefined, {
    operationName: "O",
  }),
  // More than there may be, however they are written, in the operation that is
  // run and in one that is not.
  refused(
    `mutation { ${elevenDesks((at) => `a${at}: createDesk(input: { number: ${300 + at} }) { number }`)} }`,
  ),
  refused(
    `mutation { ...A ...B } fragment A on Mutation { ${Array.from({ length: 6 }, (_, at) => `a${at}: createDesk(input: { number: ${300 + at} }) { number }`).join(" ")} } fragment B on Mutation { ${Array.from({ length: 5 }, (_, at) => `b${at}: createDesk(input: { number: ${310 + at} }) { number }`).join(" ")} }`,
  ),
  refused(`mutation { ${elevenDesks((at) => `a${at}: deleteDesk(id: ${300 + at})`)} }`),
  // Reads after a write, to one past each limit.
  refused(
    `mutation { ${MAKE} { code } reviseMember(id: "<ada>", input: {}) { ${nest(11, "mentor { ", " }", "id")} } }`,
  ),
  refused(
    `mutation { ${Array.from({ length: 10 }, (_, at) => `a${at}: reviseMember(id: "<ada>", input: {}) { ${nest(6, "mentor { team { id } badgeCodeRecord { code } deskNumberRecord { number } ", " }", "id")} }`).join(" ")} }`,
  ),
  refused(
    `mutation { a: ${MAKE} { ${"code ".repeat(700)} } ${Array.from({ length: 9 }, (_, at) => `b${at}: reviseMember(id: "<ada>", input: {}) { ...F }`).join(" ")} } fragment F on Member { ${"id name ".repeat(700)} }`,
  ),
  // Another name below a write.
  refused(`mutation { ${MAKE} { c: code } }`),
  refused(
    `mutation { ${MAKE} { code } reviseMember(id: "<ada>", input: {}) { mentor { n: name } } }`,
  ),
  // The schema, asked about itself beside a write.
  refused(`mutation { ${MAKE} { code } __schema { queryType { name } } }`),
  refused(`mutation { ${MAKE} { code } nobody }`),
  // An input that is not the schema's.
  refused(`mutation { createBadge(input: { code: "R-1", nobody: 1 }) { code } }`),
  refused(`mutation { createBadge(input: { code: "R-1", __proto__: 1 }) { code } }`),
  refused(`mutation { createBadge(input: { colour: "red" }) { code } }`),
  refused(`mutation { createBadge(input: { code: null }) { code } }`),
  refused(`mutation { createBadge(input: null) { code } }`),
  refused(`mutation { createBadge { code } }`),
  refused(`mutation { createBadge(input: "R-1") { code } }`),
  refused(`mutation { createBadge(input: { code: true }) { code } }`),
  refused(`mutation { createBadge(input: { code: "R-1", colour: ["red"] }) { code } }`),
  refused(`mutation { replaceBadge(input: { code: "R-1" }) { code } }`),
  refused(`mutation { replaceBadge(id: null, input: { code: "R-1" }) { code } }`),
  refused(`mutation { ${MAKE} }`),
  refused(`mutation { ${MAKE} { code } deleteBadge(id: "B-2") { code } }`),
  refused(`mutation { reviseProduct(id: "HERE-1", input: { stock: 2147483648 }) { stock } }`),
  refused(`mutation { reviseProduct(id: "HERE-1", input: { stock: 1.5 }) { stock } }`),
  refused(`mutation { reviseProduct(id: "HERE-1", input: { stock: 1.0 }) { stock } }`),
  refused(
    `mutation { createOrder(input: { ${ORDER.replace("EUR", '"EUR"')}, lines: ${LINE} }) { id } }`,
  ),
  refused(
    `mutation { createOrder(input: { ${ORDER.replace("EUR", "eur")}, lines: ${LINE} }) { id } }`,
  ),
  refused(`mutation { createOrder(input: { ${ORDER}, lines: [{ sku: "ABC-1" }] }) { id } }`),
  refused(`mutation { createOrder(input: { ${ORDER}, lines: [null] }) { id } }`),
  refused(`mutation { createOrder(input: { ${ORDER}, lines: [[${LINE}]] }) { id } }`),
  refused(
    `mutation { createOrder(input: { ${ORDER.replace('"2026-12-24T10:00:00Z"', "5")}, lines: ${LINE} }) { id } }`,
  ),
  // The same of a variable.
  ...[
    undefined,
    {},
    { b: null },
    { b: "R-1" },
    { b: [] },
    { b: { code: "R-1", nobody: 1 } },
    { b: { colour: "red" } },
    { b: { code: null } },
    { b: { code: 1.5 } },
    { b: { code: ["R-1"] } },
    { b: { code: "R-1", colour: { a: 1 } } },
  ].map((variables) =>
    refused(`mutation ($b: BadgeInput!) { createBadge(input: $b) { code } }`, variables),
  ),
  ...[
    { ...SENT_ORDER, currency: "eur" },
    { ...SENT_ORDER, express: "true" },
    { ...SENT_ORDER, discount: "1" },
    { ...SENT_ORDER, priority: 1.5 },
    { ...SENT_ORDER, placedAt: 5 },
    { ...SENT_ORDER, lines: null },
    { ...SENT_ORDER, lines: [null] },
    { ...SENT_ORDER, lines: [{ sku: "ABC-1" }] },
    { ...SENT_ORDER, lines: [{ sku: "ABC-1", quantity: 1, nobody: 1 }] },
    { ...SENT_ORDER, customer: { name: "Ada" } },
  ].map((o) => refused(`mutation ($o: OrderInput!) { createOrder(input: $o) { id } }`, { o })),
  // A write that fits beside a value that does not: neither is made.
  refused(`mutation ($i: ID!) { ${MAKE} { code } deleteBadge(id: $i) }`),
  refused(`mutation ($i: ID) { ${MAKE} { code } deleteBadge(id: $i) }`, { i: "B-2" }),
  refused(`mutation ($s: Boolean) { ${MAKE} { code } deleteBadge(id: "B-2") @skip(if: $s) }`),
  // What is sent under one name twice, and is not one thing.
  refused(`mutation { ${MAKE} { code } createBadge(input: { code: "R-2" }) { code } }`),
  // Two of the names a reader below is looked up by.
  refused(`mutation { constructor(input: {}) { id } }`),
  refused(`mutation { toString }`),
  refused(`subscription { createBadge(${NOTHING}) { code } }`),
];

const LONG = "k".repeat(MAX_KEY);

/** A key of more than there may be, which is no key, and one of as many as there may be. */
export const KEYS: readonly Write[] = [
  leaves(`mutation ($i: ID!) { reviseBadge(id: $i, input: { colour: "x" }) { code } }`, {
    i: LONG,
  }),
  leaves(`mutation ($i: ID!) { deleteBadge(id: $i) }`, { i: `${LONG}k` }),
  leaves(`mutation ($i: ID!) { replaceTeam(id: $i, input: { name: "x" }) { id } }`, {
    i: `${LONG}\u{1f600}`,
  }),
  refused(`mutation ($i: ID!) { deleteBadge(id: $i) { nobody } }`, { i: LONG }),
  leaves(`mutation { deleteBadge(id: "a/b/c") }`),
  writes(`mutation { reviseBadge(id: "a/b", input: { colour: "slashed" }) { code colour } }`),
];

/** How a request that is refused is on record: each handler once, and the key where there is one. */
export const RECORDED: readonly Write[] = [
  refused(`mutation { deleteBadge(id: "B-1") { nobody } }`),
  refused(`mutation { a: deleteBadge(id: "B-1") b: deleteBadge(id: "B-1") nobody }`),
  refused(`mutation { a: deleteBadge(id: "B-1") b: deleteBadge(id: "B-2") nobody }`),
  refused(
    `mutation { nobody createTeam(input: { name: "x" }) { id } replaceDesk(id: 7, input: { number: 7 }) { floor } reviseMember(id: "<ada>", input: {}) { id } }`,
  ),
  refused(`mutation ($i: ID!) { deleteOrder(id: $i) deleteProduct(id: $i) nobody }`, { i: "x" }),
  refused(`mutation { ...F ...F } fragment F on Mutation { deleteTeam(id: "<core>") nobody }`),
  refused(`query Q { teams { total } } mutation M { deleteBadge(id: "B-1") nobody }`, undefined, {
    operationName: "M",
  }),
];

export const WRITES: readonly (readonly [string, readonly Write[]])[] = [
  ["every write there is", PLAIN],
  ["a write held to a version", HELD],
  ["a write that is refused", REFUSED],
  ["what an input comes to", SENT],
  ["a default, and a variable's own text", TEXTS],
  ["several in one request", SEVERAL],
  ["a request refused whole", WHOLE],
  ["a key, however long", KEYS],
  ["what is on record of one that is refused", RECORDED],
];

/** More reads after a write than there may be, one for each `etag`. */
export const ETAGS = `mutation { ${Array.from({ length: 10 }, (_, at) => `a${at}: reviseTeam(id: "<core>", input: { name: "etag" }) { ${"etag ".repeat(at === 0 ? MAX_CALLS - 18 : 1)} }`).join(" ")} }`;
