import type { Request } from "../../golden-rust/spec/graphql-requests";
import { NO_RUN } from "../../golden-rust/spec/graphql-requests";

// Where GraphQL on Java parts from GraphQL on TypeScript, and what a graph that
// only reads is due where the shared requests say what one that can write is.

/** What each service answers a request the two part on, and why they do. */
type Parted = Readonly<{
  typescript: number;
  java: number;
  says: string;
  /**
   * What each puts on record of it, where reads are and an auditor asks: the one
   * that refuses a request has it as refused, and the one that runs it as read.
   */
  recorded: Readonly<{ typescript: readonly string[]; java: readonly string[] }>;
}>;

// Every request of the shared lists the two answer differently, by what it is
// called there. Each other one of `APART`, where the Rust service parts from the
// TypeScript one, Java answers as TypeScript does, to the character.
export const PARTS: Readonly<Record<string, Parted>> = {
  // The library holds every operation of a document to the schema, whichever
  // is run, so each is counted before it is asked to. `graphql` has a budget
  // of its own for that, and answers these.
  "a selection 150 deep in an operation that is not the one run": {
    typescript: 200,
    java: 422,
    says: "Goes more than 12 fields deep, counting the operations",
    recorded: { typescript: [], java: [] },
  },
  "another name below Query in an operation that is not the one run": {
    typescript: 200,
    java: 422,
    says: "another name, which only a field of Query may be, counting the operations",
    recorded: { typescript: [], java: [] },
  },
  "two operations that ask for more fields together than one may": {
    typescript: 200,
    java: 422,
    says: "Asks for more than 10000 fields in all, counting each for every record it is asked of, counting the operations",
    recorded: { typescript: ["badges list 200"], java: ["badges list 422"] },
  },
  // `graphql` runs out of stack over it, and says it is no document. It is
  // one, and what is nested over 200 deep in it is cut out before the library
  // parses it: it is refused for the list, where a key was due.
  "a list 3,500 deep": {
    typescript: 400,
    java: 422,
    says: "Does not fit the schema",
    recorded: { typescript: [], java: ["badges read 422"] },
  },
  // That budget again, which these are over. The library is done with either in
  // a few milliseconds.
  "one field 2,600 times over": {
    typescript: 422,
    java: 200,
    says: '{"data":{"member":{"id":"<ada>"}}}',
    recorded: { typescript: ["members read <ada> ada 422"], java: ["members read <ada> ada 200"] },
  },
  "__typename 725 times over": {
    typescript: 422,
    java: 200,
    says: '{"data":{"__typename":"Query"}}',
    recorded: { typescript: [], java: [] },
  },
};

// The list says what a graph that can write answers. This one cannot, and the
// TypeScript one made beside it cannot either.
const ONLY_READS = ["mutation { __typename }", "query A { __typename } mutation B { __typename }"];

/** The status a request is due, of a graph that only reads. */
export const dueOf = (request: Request): number =>
  NO_RUN.includes(request) && ONLY_READS.includes(request.said) ? 422 : request.due;
