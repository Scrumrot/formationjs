import { MAX_DEPTH, MAX_DOCUMENT } from "../linked/src/graphql/graph";

// Documents that are short enough to be read and unfold to more than any
// request may ask for, in each of the ways a fragment can be asked for again:
// what the walk that counts a query's cost is held to (`graphql-walk.test.ts`),
// and what the time to refuse one is measured on (`graphql.test.ts`). They
// name fields no schema here has, on a type none has, which the count does
// not look at: it is made before a document is held to the schema.

const NAMES = "abcdefghijklmnop";

/**
 * Fragments `a`, `b`, `c` and so on (after a prefix, where one is given),
 * each spreading the next so many times, and the last holding so many fields:
 * spread once, the first is the product of the numbers in visits, and a
 * little more for the spreads on the way down.
 */
export const unfolding = (spreads: readonly number[], prefix = ""): string =>
  spreads
    .map(
      (many, at) =>
        `fragment ${prefix}${NAMES[at]} on Q{${
          at === spreads.length - 1
            ? "x ".repeat(many)
            : `...${prefix}${NAMES[at + 1]} `.repeat(many)
        }}`,
    )
    .join("");

/** A document as long as one may be: what opens it, a unit as often as fits, and what closes each. */
const filled = (head: string, open: string, unit: string, close: string): string => {
  const many = Math.floor((MAX_DOCUMENT - head.length - open.length - 2) / (unit.length + 1));

  return `${head}${open}${unit.repeat(many)}${close.repeat(many)}}`;
};

/** As many fragments as a document has room for after its head, each written from its place in the row and how many there are. */
const row = (head: string, one: (at: number, of: number) => string): string => {
  // The longest one of them is written with three digits twice.
  const many = Math.floor((MAX_DOCUMENT - head.length - 40) / one(100, 1_000).length);

  return `${head}${Array.from({ length: many }, (_, at) => one(at, many)).join("")}`;
};

// Each of these unfolds a fragment to between 4,000 and 9,500 visits, which
// is under the limit, and then asks for it again at every level of something
// nested.
export const SHAPES: readonly (readonly [string, string])[] = [
  [
    // The document the review sent: 860 inline fragments inside one another,
    // each with the fragment spread at its front.
    "inline fragments inside one another, a fragment spread at the front of each",
    filled(unfolding([5, 9, 10, 10]), "{", "...{...a", "}"),
  ],
  [
    "the same, with the fragment spread before each one opens",
    filled(unfolding([9, 9, 9, 10]), "{...a", "...{...a", "}"),
  ],
  [
    // No inline fragment at all: a chain of named ones, each spreading the
    // costly one and then the next of the chain, and the last a field.
    "named fragments in a chain, each spreading a costly one and the next",
    `${row(`{...f0}${unfolding([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2])}`, (at, of) =>
      at === of - 1 ? `fragment f${at} on Q{x}` : `fragment f${at} on Q{...a...f${at + 1}}`,
    )}`,
  ],
  [
    // As deep as fields may go, with the fragment spread at each depth.
    "fields inside one another as deep as they may go, a fragment spread in each",
    `${unfolding([5, 9, 10, 10])}{${"...a x{".repeat(MAX_DEPTH - 1)}...a${"}".repeat(MAX_DEPTH - 1)}}`,
  ],
  [
    // Fragments that spread each other round in a ring: none is followed into
    // itself, and each is followed into every other on the way round.
    "fragments that spread each other in a ring, each with a costly one first",
    row(
      `{...r0}${unfolding([5, 9, 10, 10], "z")}`,
      (at, of) => `fragment r${at} on Q{...za...r${(at + 1) % of}}`,
    ),
  ],
  [
    "one fragment spread again and again in one place",
    `${unfolding([5, 9, 10, 10])}{${"...a ".repeat(600)}}`,
  ],
];
