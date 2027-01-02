import { jsonText, tsString } from "@formationjs/core";
import type { Audited, Resource } from "@formationjs/resource";

import type { GraphMutationField, GraphSchema, GraphWrite } from "./emit-graphql-schema.js";
import { graphFederationText, graphSchemaText } from "./emit-graphql-schema.js";
import {
  CSV_LIMIT,
  DEFAULT_LIMIT,
  JSON_MEDIA_TYPE,
  MAX_BODY_BYTES,
  MAX_LIMIT,
  UNSUPPORTED_ERROR,
  putsOnRecord,
  sendsJsonLines,
  versionLines,
} from "./emit-handlers.js";
import {
  ARRIVED_TYPE,
  AUDIT_ENTRY_TYPE,
  AUDIT_TYPE,
  CALLER_TYPE,
  HANDLERS_MODULE,
  serverNames,
} from "./names.js";

/**
 * A project's GraphQL surface, as the modules that answer it: the schema as
 * text, and what reads a request against it and asks the handlers.
 *
 * Nothing here is a web framework's. A binding (`@formationjs/api-hono`,
 * `@formationjs/api-express` and `@formationjs/api-fastify` each have one)
 * hands over a request's body, a way to find out who sent it and how it
 * arrived, and sends back what this says, as a resource's routes do with a
 * resource's handlers.
 *
 * Three things are decided here and nowhere else.
 *
 * The schema that is executed is the document `graphSchemaText` writes, built
 * from its text when the module loads. There is no second description of the
 * types to keep in step with it: a field is in the schema a client is given
 * exactly when it is in the one that answers.
 *
 * Every field that reads or writes storage asks a resource's handlers, the
 * ones its routes ask, and never a repository. So who may read and write what,
 * which records are a caller's, what a body is held to, which move a record's
 * state may make and what goes on record are decided where they are decided
 * for the routes, and a rule changed there is changed here.
 *
 * And a request is held to limits before anything is read for it. A query is
 * a program its sender wrote, and without them one request asks for as much
 * as its sender likes. See `GRAPH_LIMITS`.
 *
 * A subgraph (`GraphSchema.subgraph`) is the same surface with the two fields a
 * gateway asks besides, `_service` and `_entities`. What was decided about them
 * is listed here, for whoever writes them in another language.
 *
 * - `_entities` is a read. Each representation is one call of its resource's own
 *   `read` handler, through the `held` every other read goes through, so the
 *   guard, the record rules, the entry on record and the one call for a record
 *   asked for twice are the ones there are. A record that is not there and one
 *   that is not the caller's are both null. Any other refusal is that element's
 *   error and null in its place, and the others are answered.
 * - It is counted before anything is asked, from the variables where the
 *   representations come in one (`representations` in the walk): one of
 *   `calls` for each, and every field under it once for each record it is asked
 *   of. What is asked of one type inside `... on Team` counts for as many
 *   representations as are teams, and for one where none is: a selection that
 *   counted nothing could be walked without end. What has no type of its own
 *   around it counts for them all.
 * - Each representation counts towards `cost` too, as a field does, when its list
 *   is read and before anything under the field is looked at. A list written in
 *   the document is read where it stands, on every visit of the walk, and with
 *   nothing asked of it that was all the work there was and none of it counted:
 *   a document of eight thousand characters, a list of 3,800 in a fragment spread
 *   4,900 times, was over a second of one process, for nobody in particular.
 * - A representation is `__typename`, naming an entity, and its key, which is
 *   what an `ID` takes: text or a whole number. Nothing more, nothing less. One
 *   that is anything else refuses the whole request, 422, as any variable that
 *   does not fit does (and any value written in the document), in the same
 *   words, which name nothing that was sent. The specification says what a
 *   representation has to hold and not what becomes of one that does not.
 *   Apollo's own library throws for a type it does not know, which fails the
 *   whole of `_entities`, and with it `data`, since the field is never null. So
 *   an error for the one element is not what a gateway is used to, and refusing
 *   it before anything is asked costs no read. A gateway sends a bad one only
 *   where it composed a schema this service no longer has, and that is worth
 *   being loud about.
 * - A representation written in the document takes values and no variable within
 *   it. A gateway sends the list as a variable, and so may anybody else.
 * - `_service { sdl }` asks no handler and nobody who is calling, is on no
 *   record, and is the text of `graphSchemaText`. It takes no argument, so under
 *   a second name it is the same text again, and it is the largest value there
 *   is that anybody may ask for: it is refused under another name, as a field
 *   below `Query` is. `_entities` may have one, since it takes arguments, and a
 *   gateway that puts several of its questions in one request uses that.
 * - A field of a record, and of a value inside one, may have another name, which
 *   it may not in any other graph here: a gateway passes on the names its own
 *   caller gave. What stays refused is one field of one record under two names,
 *   which is the same value twice and so as often as a document has room for
 *   names. One record is one place in the answer, and not one selection: fields
 *   of one name are merged into it, through fragments or not, so the walk keeps
 *   what each place was asked for (`Names`) and every selection of it shares
 *   that. Two types inside one `_entities` are two places. A field under
 *   `@skip` or `@include` counts as asked for, whatever those come to.
 * - Two fields may have two names: a record's key and `__typename`. A gateway
 *   asks for both of every record it may have to find again, whatever its
 *   caller asked for, so `{ team { ref: id } }` comes as
 *   `{ team { ref: id id __typename } }`. Refused, no caller could rename either.
 *   And where its caller gave the key's own name to another field, the gateway
 *   asks for the key under a name it makes up: `{ team { id: name ref: id } }`
 *   comes as `{ team { id: name ref: id __typename __mesh_rss_id: id } }`. So
 *   it is any two names and not the field's own besides one. Both were seen with
 *   `@graphql-tools/federation`, in `gateway.test.ts` of `examples/golden-api`.
 *   It is the value twice and never more.
 * - And such a name has at most `name` characters (`GRAPH_LIMITS`). It is
 *   written once for every record it is asked of, where a name of a field of
 *   `Query` is written once. The fields of a page and `sdl` take no other name.
 * - Who is calling is found out where any entity named is of a resource that
 *   asks, and in the one order every request here is answered in: after the
 *   count and before any refusal that follows it, so that the refusal is on
 *   record as theirs. A request refused whole is on record as a `read` of each
 *   type it named, by the key where it named one of that type and no other.
 */

/** The folder the modules are written into, beside the app module. */
export const GRAPH_FOLDER = "graphql";
/** The one address the surface is served at. Fixed: a project chooses whether, not where. */
export const GRAPH_PATH = "/graphql";
export const GRAPH_SCHEMA_MODULE = "schema";
export const GRAPH_MODULE = "graph";
export const GRAPH_ROUTES_MODULE = "routes";
/** What a binding's module exports, and the app module mounts. One name under every framework. */
export const GRAPH_ROUTES_FACTORY = "createGraphRoutes";
/** What the framework-free module exports, and a binding calls. */
export const GRAPH_FACTORY = "createGraph";

/**
 * The package the generated modules import, and the range a project that
 * turns the surface on lists it at. The reference implementation, which has
 * no dependencies of its own. `scripts/check-advisories.mjs` reads this line
 * for the floor it asks the advisory database about, so it stays one line.
 */
export const GRAPH_DEPENDENCY = { name: "graphql", range: "^16.15.0" } as const;

/**
 * What one request may ask for. Fixed, and the same in every project: a limit
 * a project could raise is a limit somebody raises to make one query pass.
 *
 * Each is counted from the document before anything is read for it, so a
 * request over one costs the parse of its document and one walk of it. The
 * walk has one count, which every selection it visits adds to, and it visits
 * no more once that is over `cost`: so it is `cost` visits and one at the
 * most, whatever the document unfolds to and however its fragments are nested.
 *
 * `depth`: how many fields deep a query may go. A list is two deep before a
 * record's own fields (`threads { items { subject } }`), a record another
 * points at is one more for each, and a value inside a record one more for
 * each level it has. Twelve reads a list, five records in a row from it, and
 * what those hold. It is what bounds how many reads wait on one another. A
 * fragment written where it stands (`... { }`) is not a field and adds no
 * depth, so those are held to the same number apart: twelve inside one
 * another with no field between. Without that a document has room for about
 * 1,600, and everything that follows a document goes a call deeper for each.
 *
 * `calls`: how many times the handlers may be asked. A record a field points
 * at is one call for each record that has the field, so under a list it is
 * one for each record of the page. `MAX_LIMIT` and one is the largest page
 * and one record each of its records points at: what the routes answer in
 * that many requests, and no more.
 *
 * A record's version (`etag`) counts as one of them too, for each record it
 * is asked of. It is the record written out and hashed, which is what a read
 * of one record costs this process on the routes: 3 ms for a record of 100 kB.
 *
 * `writes`: how many fields of `Mutation` one request may ask for. Each is a
 * transaction of its own, made after the one before it, so this is what one
 * request to change things can hold up, and how far one that is not atomic
 * can get before it stops. Ten, as for the lists, which wait on one another
 * for the same reason: the writes one screen saves, and no import. A file of
 * records goes to the route that takes one, which stores all of it or none.
 *
 * `lists`: how many of those calls may be for a list. A record is read by
 * its key, which a database answers from an index. A list is a page and a
 * count of every record it could hold, and either may be a read of the whole
 * table: narrowed by text it contains, a list of 300,000 records took a real
 * Postgres 1.6 seconds, and 150 of them in one query held every connection
 * of a pool of ten for 42 seconds, with a record asked by its key over the
 * routes meanwhile answered after 20 seconds where it takes 2 ms. So a query
 * has ten lists at the most, which is room for the lists one screen shows,
 * and they are asked one after another: at any moment a query asks a
 * database for what one request to the routes asks, a page and its count.
 *
 * `cost`: every field asked for counts one, and so does every fragment
 * spread, for each record it is asked of. A list counts each record of its
 * page besides, asked for or not, since the page is read either way. So a
 * field asked for twice, under another name or through a fragment, costs
 * twice, and nothing asked for is free. `CSV_LIMIT` is the most records one
 * request to the routes is ever handed (a list as a file), and is fifty
 * fields of each record of the largest page.
 *
 * `key`: how long a key a record is asked for by may be, in characters. One
 * over this names nothing, as its handler says once it has asked who is
 * calling, and no more of it than this is handed on or put on record. It is
 * what is put on record that the number is for. A key comes in a body here,
 * and one variable may be the key of every field a request names: a request
 * that is refused whole is on record once for each of them, with the key, and
 * so is one that is answered, once for each resource. At the 16,384 a route
 * can be sent in an address, which this was, fifty fields of one request
 * from nobody in particular were five megabytes on record, every character
 * of a key of control characters being six there. At this, what one request
 * puts on record is about what its sender could have had put there by asking
 * the routes as many bytes. No key anybody gave a record is as long: a
 * generated one is 36 characters, and Postgres takes none over 2,704 bytes.
 *
 * `match`: how long the version a write is held to may be, in characters. A
 * handler is handed it as the `If-Match` a route is sent, and looks for blanks
 * at its end in time that grows as the square of a run of them: 5.5 seconds
 * for a hundred thousand spaces, which a body has room for, and 150 ms for as
 * many as Node takes in a request's first lines. A version is 18 characters,
 * so this is room for fifty, and one over it names no version.
 *
 * `name`: how long a name a request gives a field of a record may be, in
 * characters. Only a subgraph takes one. It is answered once for each record
 * it is asked of, so without this one name as long as a document has room for,
 * in a fragment that ten lists of the largest page spread, is fifteen million
 * characters of names from eight thousand. Held to this, the names of an
 * answer are `cost` times 64 characters at the most. It is as long as a
 * column's name may be in Postgres, which is longer than anybody types.
 *
 * `document`: how long a query may be, in characters, counted before it is
 * parsed. Checking a document against the schema takes time that grows
 * faster than its length, and the check is done before any handler asks who
 * is calling, so anybody can have it done. What bounds it is the library's
 * own budget of 500,000 comparisons: once that is spent it gives the check
 * up, and the document is refused. Measured on the golden project's schema,
 * the costliest document of eight thousand characters spends all of it and
 * is checked in 50 to 105 ms: one name nested in itself four or eight deep
 * (`a{a{a{a{a}}}}`), as often as fits, in the operation or in a fragment
 * nothing spreads. That shape has spent the budget by four thousand
 * characters, and at the size of a body the routes take (`MAX_BODY_BYTES`)
 * it is about 150 ms. One field of `Query` asked for 290 times over, which
 * was taken for the costliest, is 25 to 40 ms. So this limit halves the
 * worst and does not make it small. Eight thousand is also what the other
 * limits leave room for: 130 records by their keys, or every field of a
 * dozen resources.
 */
export const GRAPH_LIMITS = {
  depth: 12,
  calls: MAX_LIMIT + 1,
  lists: 10,
  writes: 10,
  cost: CSV_LIMIT,
  document: 8_000,
  key: 1_024,
  match: 1_024,
  name: 64,
} as const;

/**
 * How many names a request does not have a 422 says back, before it only
 * counts them. Not one of `GRAPH_LIMITS`: those say what a query may ask for,
 * and this is about an answer's size. The generated comment says why it is a
 * bound at all, and why this one.
 */
const NAMED_BACK = 8;

/** One resource the graph answers for, as whatever writes the modules is told of it. */
export type GraphServed = Readonly<{
  resource: Resource;
  /** Its key in the app's `Repositories`: `purchaseOrders`. */
  name: string;
  /** Where its handlers module is, from the graph's own, without an extension. */
  handlers: string;
  /** Whether its handlers ask who is calling, and so take a caller first. */
  guarded: boolean;
}>;

export type GraphInput = Readonly<{
  schema: GraphSchema;
  /** Every resource of the project that has routes, in the project's order. */
  served: readonly GraphServed[];
  /** What the project puts on record: its writes, or its reads too. */
  audited?: Audited;
  /** Where the app module is, from the graph's own, without an extension: its types are declared there. */
  app: string;
}>;

/** The resources the schema has a field to ask for, of `Query` or of `Mutation`, with which each has. */
const asked = (input: GraphInput) =>
  input.served
    .map((served) => ({
      ...served,
      read: input.schema.query.some(
        (root) => root.resource === served.resource.name && root.operation === "read",
      ),
      list: input.schema.query.some(
        (root) => root.resource === served.resource.name && root.operation === "list",
      ),
      writes: input.schema.mutation.filter((root) => root.resource === served.resource.name),
    }))
    .filter((served) => served.read || served.list || served.writes.length > 0);

/**
 * What a binding is told, to write the one route that answers GraphQL. The
 * same under every framework: what differs between them is how a request's
 * parts are handed over, and none of that is the project's to say.
 */
export type GraphRoutesInput = Readonly<{
  /** Where the app module is, from this one, without an extension: its types are declared there. */
  app: string;
  /** Whether anything the graph answers for asks who is calling, and so whether the route takes `identify`. */
  identifies: boolean;
  /** Whether anything the graph is asked goes on record, and so whether the route takes `audit`. */
  records: boolean;
}>;

/** Whether any resource the graph answers for asks who is calling. */
export const graphIdentifies = (input: Pick<GraphInput, "schema" | "served">): boolean =>
  asked({ ...input, app: "" }).some((served) => served.guarded);

/** Whether what the graph reads goes on record: the project keeps its reads. */
const keepsReads = (audited: Audited | undefined): boolean => audited === "reads-and-writes";

/**
 * Whether anything the graph is asked goes on record. A write does in every
 * project, so a graph that can write takes `audit` whatever the project keeps,
 * and one that only reads takes it where the project keeps its reads.
 */
export const graphRecords = (input: Pick<GraphInput, "schema" | "audited">): boolean =>
  keepsReads(input.audited) || input.schema.mutation.length > 0;

/** A text as the lines of an array in a generated module, a line of it to each. */
const textLines = (text: string): readonly string[] =>
  text.split("\n").map((line) => `${tsString(line)},`);

/**
 * The schema as a module: the document, a line of it to a line of the file,
 * so that a change to the schema reads as one in a diff. Text and not a
 * `.graphql` file beside the code: a file would have to be found when the
 * service starts, from wherever it was built to, and a module is carried
 * along by whatever carries the code.
 */
export const emitGraphSchema = (schema: GraphSchema): string =>
  [
    "/**",
    " * The GraphQL schema this service answers, as the document a client is given.",
    ` * \`POST ${GRAPH_PATH}\` builds the schema it executes from this text and from`,
    ...(schema.subgraph === undefined
      ? [" * nothing else, so what is written here is what is served."]
      : [
          " * `federationText`, and answers a gateway this text alone (`_service`).",
          " *",
          " * It is written as a subgraph of Apollo Federation 2. A type with `@key` is an",
          " * entity: a gateway may ask a record of it by that field alone.",
        ]),
    " */",
    "export const schemaText = [",
    ...textLines(graphSchemaText(schema)),
    `].join("\\n");`,
    "",
    ...(schema.subgraph === undefined
      ? []
      : [
          "/**",
          " * What the specification of a subgraph defines, and the fields of `Query` a",
          " * gateway asks. Read after `schemaText` to build the schema that runs, and not",
          " * sent to a gateway, which has these definitions of its own.",
          " */",
          "export const federationText = [",
          ...textLines(graphFederationText(schema)),
          `].join("\\n");`,
          "",
        ]),
  ].join("\n");

/**
 * What a field is answered where its project has no handler of the kind it
 * asks, in the generated module: there is no such record. Never asked, since
 * no field is written for a handler no resource has. It is there because
 * `Asking` has both of its functions in every project.
 */
const NOTHING_ASKED = "{ status: 404 }";

/** The root types whose fields go on record, as the generated comments name them. */
const rootsSaid = (reads: boolean, writes: boolean): string =>
  [...(reads ? ["`Query`"] : []), ...(writes ? ["`Mutation`"] : [])].join(" or ");

/** A union of names as a type, or `never` for none. */
const union = (names: readonly string[]): string =>
  names.length === 0 ? "never" : names.map((name) => tsString(name)).join(" | ");

const key = (name: string): string => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : tsString(name));

const dot = (target: string, name: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? `${target}.${name}` : `${target}[${tsString(name)}]`;

/** The handlers a field of `Mutation` asks, as the generated module types one. */
const WRITE_OPERATIONS: readonly GraphWrite[] = ["create", "update", "revise", "remove"];

/**
 * What reads a request for the record: the fields it asked of `Query` in a
 * project that keeps its reads, and of `Mutation` in every project that has
 * one, whatever became of them. Left out of a project that puts neither on
 * record, where nothing would call it and what nothing calls does not compile
 * under `noUnusedLocals`.
 *
 * `joins` is whether a gateway may ask for records by their keys: what it asks
 * is a read, and is on record as one where reads are kept.
 */
const forTheRecord = (reads: boolean, writes: boolean, joins: boolean): readonly string[] => [
  "// ---- What was asked for, for the record -----------------------------------------",
  "",
  `/** A field of ${rootsSaid(reads, writes)} a request asked for: of which resource, which handler, and of which record where it named one alone. */`,
  "type Asked = Readonly<{",
  "slug: string;",
  `operation: ${union([...(reads ? ["read", "list"] : []), ...(writes ? WRITE_OPERATIONS : [])])};`,
  "key?: string;",
  "guarded: boolean;",
  "}>;",
  "",
  "/** What a selection has itself: its fields, and the fragments it spreads. */",
  "type Direct = Readonly<{ fields: FieldNode[]; spreads: string[] }>;",
  "",
  "/**",
  " * The fields a selection has itself, and the fragments it spreads, through",
  " * inline fragments and no further. Each selection is looked at once and put",
  " * with what was found before it, in two lists made for this walk and added",
  " * to as it goes: copied at each step, or at each inline fragment, they would",
  " * be copied as many times as a document has selections, and the work would",
  " * be the square of its length.",
  " *",
  " * Inline fragments are gone into `MAX_DEPTH` deep and no deeper, which is as",
  " * deep as a query that is run may have them (`selected`). A document has",
  " * room for about 1,600 inside one another, this goes a call deeper for each,",
  " * and what does that for as deep as a sender likes runs out of stack where",
  ` * the sender chooses. What is asked of ${rootsSaid(reads, writes)} inside more of them than that`,
  " * is not looked for: such a request is refused whole, and is on record as",
  " * what it asked above there.",
  " */",
  "const directly = (",
  "set: SelectionSetNode,",
  "so: Direct = { fields: [], spreads: [] },",
  "inline = 0,",
  "): Direct =>",
  "set.selections.reduce<Direct>((found, selection) => {",
  "// No `default` arm: a new kind of selection has to say what it holds.",
  "switch (selection.kind) {",
  "case Kind.FIELD:",
  "found.fields.push(selection);",
  "",
  "return found;",
  "case Kind.INLINE_FRAGMENT:",
  "return inline >= MAX_DEPTH",
  "? found",
  ": directly(selection.selectionSet, found, inline + 1);",
  "case Kind.FRAGMENT_SPREAD:",
  "found.spreads.push(selection.name.value);",
  "",
  "return found;",
  "}",
  "}, so);",
  "",
  "/**",
  ` * Every field an operation asks of ${rootsSaid(reads, writes)}, its own and those of the`,
  " * fragments it spreads there, each fragment read once however often it is",
  " * spread. An inline fragment is read where it stands, however many are",
  " * inside one another.",
  " */",
  "const atTheTop = (",
  "sets: readonly SelectionSetNode[],",
  "fragments: ReadonlyMap<string, FragmentDefinitionNode>,",
  "seen: readonly string[],",
  "): readonly FieldNode[] => {",
  "const read = sets.map((set) => directly(set));",
  "const next = [...new Set(read.flatMap((one) => one.spreads))].filter(",
  "(name) => !seen.includes(name),",
  ");",
  "const fields = read.flatMap((one) => one.fields);",
  "",
  "return next.length === 0",
  "? fields",
  ": [",
  "...fields,",
  "...atTheTop(",
  "next.flatMap((name) => {",
  "const fragment = fragments.get(name);",
  "",
  "return fragment === undefined ? [] : [fragment.selectionSet];",
  "}),",
  "fragments,",
  "[...seen, ...next],",
  "),",
  "];",
  "};",
  "",
  "/**",
  ` * The key a field of ${rootsSaid(reads, writes)} names: its \`id\`, where that is a value or a`,
  " * variable that was sent as one. As its handler would be asked by it, so",
  " * that no more of a key is on record here than there (`keyed`). A whole number",
  " * past 2^53 is no key that was sent: it was read as the nearest number there",
  " * is, and its digits are another record's (`roundedIn`).",
  " */",
  "const keyOf = (field: FieldNode, variables: Readonly<Record<string, unknown>>): string | undefined => {",
  `const value = field.arguments?.find((argument) => argument.name.value === "id")?.value;`,
  "const sent =",
  "value?.kind === Kind.VARIABLE && Object.hasOwn(variables, value.name.value)",
  "? variables[value.name.value]",
  ": undefined;",
  "",
  "return value?.kind === Kind.STRING || value?.kind === Kind.INT",
  "? keyed(value.value)",
  `: typeof sent === "string" ||`,
  `(typeof sent === "number" && (Number.isSafeInteger(sent) || !Number.isInteger(sent)))`,
  "? keyed(String(sent))",
  ": undefined;",
  "};",
  "",
  "/**",
  ` * What a request asked of ${rootsSaid(reads, writes)}, for the record: one for each handler of`,
  " * each resource, however many times it was asked, in the schema's order. So",
  " * a request that is refused whole is on record as so many entries as the",
  ` * schema has fields, and never as many as its sender wrote. ${writes ? "One that is about" : "A read names its"}`,
  ...(writes
    ? [
        " * one record names it, where the request named one record of that resource to",
        " * it and no other.",
      ]
    : [" * record where the request asked for one record of that resource and no other."]),
  ...(reads && joins
    ? [
        " *",
        " * A record a gateway asks for (`_entities`) is a read of it like any other, and",
        " * is put with the reads of its resource. One of a type this service does not",
        " * answer for is a read of nothing.",
      ]
    : []),
  ...(writes && !reads
    ? [
        " *",
        " * Nothing for a query: this project puts what changes a record on record, and",
        " * not what only reads one.",
      ]
    : []),
  " */",
  "const askedOf = (",
  "operation: OperationDefinitionNode,",
  "fragments: ReadonlyMap<string, FragmentDefinitionNode>,",
  "variables: Readonly<Record<string, unknown>>,",
  ...(reads && joins ? ["represented: (field: FieldNode) => Represented,"] : []),
  "): readonly Asked[] => {",
  ...(writes
    ? [
        ...(reads
          ? []
          : ["if (operation.operation !== OperationTypeNode.MUTATION) return [];", ""]),
        "const fields = atTheTop([operation.selectionSet], fragments, []);",
        ...(reads
          ? [
              "const roots: ReadonlyMap<string, Root | Write> =",
              "operation.operation === OperationTypeNode.MUTATION ? WRITES : ROOTS;",
              "",
            ]
          : [""]),
      ]
    : ["const fields = atTheTop([operation.selectionSet], fragments, []);", ""]),
  ...(reads && joins
    ? [
        "// Each list once, however many fields were handed it: a variable is one list.",
        `const lists = new Set(fields.filter((field) => field.name.value === "_entities").map(represented));`,
        "const named = [...lists].flatMap((list) => list.named);",
        "",
      ]
    : []),
  `return [...${!writes ? "ROOTS" : reads ? "roots" : "WRITES"}].flatMap(([name, root]) => {`,
  "const asked = fields.filter((field) => field.name.value === name);",
  ...(reads && joins
    ? [
        `const joined = root.operation === "read" ? named.filter((one) => one.type === root.type) : [];`,
        "const keys = [",
        "...new Set([",
        "...asked.map((field) => keyOf(field, variables)),",
        "...joined.map(({ key }) => (key === undefined ? undefined : keyed(key))),",
        "]),",
        "];",
      ]
    : ["const keys = [...new Set(asked.map((field) => keyOf(field, variables)))];"]),
  "const [only] = keys;",
  "",
  reads && joins ? "return asked.length + joined.length === 0" : "return asked.length === 0",
  "? []",
  ": [",
  "{",
  "slug: SERVED[root.of].slug,",
  "operation: root.operation,",
  `...(${writes ? `root.operation !== "create"${reads ? ` && root.operation !== "list"` : ""}` : `root.operation === "read"`} && keys.length === 1 && only !== undefined`,
  "? { key: only }",
  ": {}),",
  "guarded: SERVED[root.of].guarded,",
  "},",
  "];",
  "});",
  "};",
  "",
];

/**
 * What reads the records a gateway asks for (`_entities`), in the module of a
 * subgraph that has an entity: what one names, the scalar that refuses what
 * names none, and how many there are of each type, which the walk counts.
 */
const representations: readonly string[] = [
  "// ---- The records a gateway asks for ----------------------------------------------",
  "",
  "/** A record by its type and its key, as far as it could be read: a key that is no key is not here. */",
  "type Representation = Readonly<{ type: string; of: Readable; key: string | undefined }>;",
  "",
  "/**",
  " * What a representation names, or nothing where it names no type this service",
  " * answers for. A key is read as an `ID` is: text, or a whole number that is",
  " * read as itself (`roundedIn`: past 2^53 its digits are another record's). It",
  " * looks at two names of whatever it is handed and no further, so it costs the",
  " * same however much was sent.",
  " */",
  "const representationOf = (value: unknown): Representation | undefined => {",
  `const own = (name: string): unknown => isRecord(value) && Object.hasOwn(value, name) ? value[name] : undefined;`,
  `const type = own("__typename");`,
  "",
  `if (typeof type !== "string") return undefined;`,
  "",
  "const entity = ENTITIES.get(type);",
  "",
  "if (entity === undefined) return undefined;",
  "",
  "const key = own(entity.by);",
  "",
  "return {",
  "type,",
  "of: entity.of,",
  `key: typeof key === "string" ? key : Number.isSafeInteger(key) ? String(key) : undefined,`,
  "};",
  "};",
  "",
  "/**",
  " * A representation written in the document, as the value it would have been sent",
  " * as. One level of it: a key is no more than that. A variable inside one is not",
  " * read, and so is no key.",
  " */",
  "const inDocument = (node: ValueNode): unknown =>",
  "node.kind === Kind.OBJECT",
  "? Object.fromEntries(",
  "node.fields.map(({ name, value }) => [",
  "name.value,",
  "value.kind === Kind.STRING || value.kind === Kind.INT ? value.value : undefined,",
  "]),",
  ")",
  ": undefined;",
  "",
  "/**",
  " * What the scalar of a representation takes: a type that is an entity, its key,",
  " * and nothing more. Told to the library by throwing, as it hears it. It refuses",
  " * the whole request, before anything is asked for it: a gateway that sends",
  " * anything else has composed a schema this service does not have, and every",
  " * answer it put together from the rest would be a guess. What it is told is",
  " * where, as for any variable that does not fit, and nothing of what it sent.",
  " */",
  "const represents = (value: unknown): unknown => {",
  "if (isRecord(value) && representationOf(value)?.key !== undefined && Object.keys(value).length === 2) {",
  "return value;",
  "}",
  "",
  `throw new TypeError("Not a representation");`,
  "};",
  "",
  "// Written to the library's own object, once, when the module loads: it has no",
  "// other way to be told what a scalar of the document takes, and until it is told",
  "// it takes anything.",
  `const anyType = schema.getType("_Any");`,
  "",
  "if (anyType instanceof GraphQLScalarType) {",
  "Object.assign(anyType, {",
  "parseValue: represents,",
  "parseLiteral: (value: ValueNode): unknown => represents(inDocument(value)),",
  "});",
  "}",
  "",
  "/**",
  " * A list of representations, as the walk counts it: how many there are, whether",
  " * they can be read or not, how many of each type, whether any is of a resource",
  " * that asks who is calling, and what each that could be read names.",
  " */",
  "type Represented = Readonly<{",
  "many: number;",
  "counts: ReadonlyMap<string, number>;",
  "asks: boolean;",
  "named: readonly Representation[];",
  "}>;",
  "",
  "/** A value that was sent as a list. One that is no list is a list of it, as the language reads one. */",
  "const listedIn = (value: unknown): Represented => {",
  "const all: readonly unknown[] = Array.isArray(value) ? value : [value];",
  "const named = all.flatMap((one) => representationOf(one) ?? []);",
  "const counts = named.reduce(",
  "(found, { type }) => found.set(type, (found.get(type) ?? 0) + 1),",
  "new Map<string, number>(),",
  ");",
  "",
  "return {",
  "many: all.length,",
  "counts,",
  "asks: named.some(({ of }) => SERVED[of].guarded),",
  "named,",
  "};",
  "};",
  "",
  "/**",
  " * The representations a field is handed, as the document and the variables give",
  " * them, before either is checked: in a variable, which is how a gateway sends",
  " * them, in that variable's default, or in the document, where one of a list may",
  " * be a variable too. `lists` is each variable and each default, read as a list",
  " * already, and `defaults` each default, read as one representation already: a",
  " * default may be most of a document, and the rest of the document may name it",
  " * thousands of times.",
  " */",
  "const representedBy = (",
  "field: FieldNode,",
  "variables: Readonly<Record<string, unknown>>,",
  "lists: ReadonlyMap<string, Represented>,",
  "defaults: ReadonlyMap<string, unknown>,",
  "): Represented => {",
  "const one = (node: ValueNode): unknown =>",
  "node.kind !== Kind.VARIABLE",
  "? inDocument(node)",
  ": Object.hasOwn(variables, node.name.value)",
  "? variables[node.name.value]",
  ": defaults.get(node.name.value);",
  `const value = field.arguments?.find((argument) => argument.name.value === "representations")?.value;`,
  "",
  "return value?.kind === Kind.VARIABLE",
  "? (lists.get(value.name.value) ?? listedIn(undefined))",
  ": listedIn(value?.kind === Kind.LIST ? value.values.map(one) : value && one(value));",
  "};",
  "",
];

/**
 * What a handler that writes takes of a request, in its order, between the
 * caller and how the request arrived. Exhaustive on purpose: a new write has
 * to say here what it is handed.
 */
const OWN_PARTS: Readonly<Record<GraphWrite, readonly string[]>> = {
  create: ["sent"],
  update: ["key", "sent", "ifMatch"],
  revise: ["key", "sent", "ifMatch"],
  remove: ["key", "ifMatch"],
};

/**
 * The module that answers a request, with no web framework in it.
 *
 * Most of it is the same text in every project: how a request is read, how
 * it is held to the limits, and how what the handlers say becomes an answer.
 * What is a project's own is three tables (the fields of `Query`, the fields
 * that answer the record another points at, and the handlers each asks) and
 * whether a caller and a record of the request are handed in at all.
 */
export const emitGraph = (input: GraphInput): string => {
  const served = asked(input);
  const identifies = served.some((one) => one.guarded);
  // What is asked here that goes on record: what is read, where the project
  // keeps that, and what is written, always.
  const keptReads = keepsReads(input.audited);
  const keeps = graphRecords(input);
  const readable = served.filter((one) => one.read);
  const listable = served.filter((one) => one.list);
  // Whether any resource has a `read`, and whether any has a `list`. A project
  // may have only the one: records that are listed and never read by their key,
  // or the other way about. The table of the handlers it has none of is then a
  // table of no names (`type Readable = never`), and to look a name up in that
  // does not compile: the compiler knows there is none. So what would look one
  // up is left out of such a project, with what only it reads, since what
  // nothing reads does not compile either (`noUnusedLocals`). Nothing could
  // have reached it: no field of `Query` is written for a handler a resource
  // has not got, and no field answers a record that cannot be read.
  const anyRead = readable.length > 0;
  const anyList = listable.length > 0;
  const writable = served.filter((one) => one.writes.length > 0);
  // The same again for writes. A project where nothing can be written is
  // written the module it had before there were mutations.
  const anyWrite = writable.length > 0;
  const versioned = input.schema.versions;
  const [version] = versioned;
  // What the version of a record adds to a query's cost, where a type has one.
  const versionCost: readonly string[] =
    version === undefined
      ? []
      : [
          "// Its version is made of the whole record, and counts as a read of it does.",
          "if (name === VERSION && VERSIONED.has(within.of)) {",
          `return below({ kind: "value" }, { ...own, calls: own.calls + each });`,
          "}",
          "",
        ];
  const byResource = (name: string) => served.find((one) => one.resource.name === name);
  // Whether a gateway joins this schema to others, and the types it may then ask
  // a record of by its key. There may be none of those, and then no more is
  // written than what answers `_service`.
  const isSubgraph = input.schema.subgraph !== undefined;
  const entities = (input.schema.subgraph?.entities ?? []).flatMap(({ resource, key: by }) => {
    const of = byResource(resource);

    return of === undefined ? [] : [{ type: resource, of: of.name, by }];
  });
  const joins = entities.length > 0;
  // What a field of a record that asks no handler holds, as the walk calls it. In
  // a subgraph a value inside a record is told from any other, since its fields
  // may have another name.
  const inside = isSubgraph ? "part" : "value";
  // The scalars the schema declares for itself: a day, a point in time. Each
  // only where a field is one, so a project may have neither.
  const scalars = input.schema.definitions.flatMap((definition) =>
    definition.kind === "scalar" ? [definition.name] : [],
  );
  const appTypes = [
    ...(keeps ? [ARRIVED_TYPE, AUDIT_TYPE, AUDIT_ENTRY_TYPE] : []),
    ...(identifies ? [CALLER_TYPE] : []),
    "Repositories",
  ];
  // What every function that asks a handler is handed after what it asks for,
  // as its parameters are declared and as they are passed along.
  const handed = [
    ...(identifies ? [`caller: ${CALLER_TYPE}`] : []),
    ...(keptReads ? [`arrived: ${ARRIVED_TYPE}`] : []),
  ];
  const passed = [...(identifies ? ["caller"] : []), ...(keptReads ? ["arrived"] : [])];
  const takes = (first: string): string => [first, ...handed].join(", ");
  // The same parameters where one resource's handler is asked: the caller is
  // named only where the handler takes one, since a parameter nothing reads
  // does not compile under `noUnusedParameters`.
  const names = (first: string, guarded: boolean): string =>
    [
      first,
      ...(identifies ? [guarded ? "caller" : "_caller"] : []),
      ...(keptReads ? ["arrived"] : []),
    ].join(", ");
  // The name a resource's own mark for a body over the limit is imported under,
  // where one of its writes takes an input. Every handlers module has a mark of
  // its own under the one name, so each is renamed, and by its place in the
  // list: a name made from the resource's would be one more that some other
  // resource's could be read as.
  const overOf = (one: (typeof served)[number]): string | undefined =>
    one.writes.some((root) => root.operation !== "remove")
      ? `TOO_LARGE_${served.indexOf(one) + 1}`
      : undefined;
  /** One field of `Mutation` with the handler it asks, handed what its route hands it. */
  const writing = (one: (typeof served)[number], root: GraphMutationField): string => {
    const own = OWN_PARTS[root.operation];

    return `[${tsString(root.name)}, (${[`{ ${own.join(", ")} }`, ...(identifies ? [one.guarded ? "caller" : "_caller"] : []), "arrived"].join(", ")}) => ${dot("handlers", one.name)}.${root.operation}(${[...(one.guarded ? ["caller"] : []), ...own, "arrived"].join(", ")})],`;
  };

  return [
    "import {",
    "GraphQLError,",
    "GraphQLIncludeDirective,",
    ...(scalars.length === 0 && !joins ? [] : ["GraphQLScalarType,"]),
    "GraphQLSkipDirective,",
    "Kind,",
    "NoSchemaIntrospectionCustomRule,",
    "OperationTypeNode,",
    "assertValidSchema,",
    "buildSchema,",
    "execute,",
    "getArgumentValues,",
    "getDirectiveValues,",
    "getNamedType,",
    "getVariableValues,",
    "isInputObjectType,",
    "isLeafType,",
    "isListType,",
    "isNonNullType,",
    "isObjectType,",
    "parse,",
    "specifiedRules,",
    "typeFromAST,",
    "validate,",
    `} from ${tsString(GRAPH_DEPENDENCY.name)};`,
    "import type {",
    "DocumentNode,",
    "FieldNode,",
    "FragmentDefinitionNode,",
    "GraphQLFieldResolver,",
    "GraphQLNamedType,",
    "GraphQLOutputType,",
    "GraphQLType,",
    ...(joins ? ["GraphQLTypeResolver,"] : []),
    ...(joins ? ["NamedTypeNode,"] : []),
    "OperationDefinitionNode,",
    "SelectionNode,",
    "SelectionSetNode,",
    "ValueNode,",
    `} from ${tsString(GRAPH_DEPENDENCY.name)};`,
    "",
    `import type { ${appTypes.join(", ")} } from ${tsString(input.app)};`,
    ...served.map(
      (one) =>
        `import { ${[...(overOf(one) === undefined ? [] : [`TOO_LARGE as ${overOf(one)}`]), serverNames(one.resource).handlersFactory].join(", ")} } from ${tsString(one.handlers)};`,
    ),
    `import { ${isSubgraph ? "federationText, " : ""}schemaText } from "./${GRAPH_SCHEMA_MODULE}";`,
    "",
    "/**",
    ` * What \`POST ${GRAPH_PATH}\` answers, with no web framework in it. A binding hands`,
    " * over a request's body" +
      (identifies ? ", a way to find out who sent it" : "") +
      (keeps ? " and how it arrived" : "") +
      ",",
    " * and sends back what this says: the status, the body, and nothing it decided.",
    " *",
    " * The schema is the document in `./schema`, built from its text. Every field",
    ...(anyWrite
      ? [
          " * that reads or writes storage asks a resource's handlers, the ones its routes",
          " * ask, and never a repository: who may read and write what, which records are a",
          " * caller's, what a write may hold and what goes on record are decided there,",
          " * once, for both.",
          " *",
          " * It answers a query and a mutation. The fields of a mutation are asked one",
          " * after another, and each is a write of its own: a request with several is not",
          " * atomic. Nothing is followed: the schema has no subscription. It does not",
        ]
      : [
          " * that reads storage asks a resource's handlers, the ones its routes ask, and",
          " * never a repository: who may read what, which records are a caller's and",
          " * what goes on record are decided there, once, for both.",
          " *",
          " * It answers a query and nothing else. Nothing is changed here and nothing is",
          " * followed: the schema has no mutation and no subscription. It does not",
        ]),
    ...(isSubgraph
      ? [
          " * answer introspection either, and what it says of a query that does not fit",
          " * the schema is where, and never which names would have. Its schema is no",
          " * secret for that: `_service` gives its text to whoever asks.",
        ]
      : [
          " * describe itself either (introspection is off), and what it says of a query",
          " * that does not fit the schema is where, and never which names would have.",
        ]),
    ...(isSubgraph
      ? [
          " *",
          " * It is a subgraph: a gateway joins its schema to those of other services, and",
          " * asks it on their callers' behalf. So it answers a gateway its schema, to",
          " * compose (`_service`)" +
            (joins
              ? ", and the records another service's answer holds the keys"
              : ". It has no record to be asked for by its key: no resource"),
          joins
            ? " * of (`_entities`). Each of those is a read of that record, asked of the handler"
            : " * of it has both a `read` and a key the schema can say.",
          ...(joins ? [" * its route asks, as whoever is calling."] : []),
        ]
      : []),
    " */",
    "",
    "/** The most bytes of a body that are read, as for a body the routes take. */",
    `export const MAX_BODY_BYTES = ${MAX_BODY_BYTES};`,
    "",
    "/**",
    " * What one request may ask for. Fixed, and each counted from the document",
    " * before anything is read for it. The count is one walk of the document, and",
    " * the walk is held to `MAX_COST` itself: see `selected`.",
    " *",
    " * `MAX_DOCUMENT`: the characters of a query, counted before it is parsed.",
    " * Checking a document against the schema takes time that grows faster than",
    " * its length, and the check is done before any handler asks who is calling,",
    " * so anybody can have it done. What bounds it is the library's own budget of",
    " * comparisons: the costliest document of this length spends all of it, which",
    " * takes tens of milliseconds, and is then refused.",
    " *",
    " * `MAX_DEPTH`: how many fields deep a query goes. A list is two deep before a",
    " * record's own fields, and each record another points at is one more. It is",
    " * what bounds how many reads wait on one another. A fragment written where it",
    " * stands (`... { }`) is no field: those go this many inside one another and",
    " * no more, so that nothing here follows a document deeper than a number.",
    " *",
    " * `MAX_CALLS`: how many times the handlers are asked. A record a field points",
    " * at is one call for each record that has the field, so under a list it is one",
    ` * for each record of the page. ${GRAPH_LIMITS.calls} is the largest page (${MAX_LIMIT}) and one record`,
    " * each of its records points at." +
      (version === undefined ? "" : ` A record's version (\`${version.name}\`) counts as`),
    ...(version === undefined
      ? []
      : [
          " * one too, for each record it is asked of: it is the record written out and",
          " * hashed, as a read of it on the routes is.",
        ]),
    ...(joins
      ? [
          " * A record a gateway asks for by its key (`_entities`) is one call, and what is",
          " * asked of it counts towards `MAX_COST` once for each such record. They are",
          " * counted as they were sent, in the variables too, before any is looked for.",
        ]
      : []),
    " *",
    ...(anyWrite
      ? [
          " * `MAX_WRITES`: how many fields of `Mutation` it asks for. Each is a transaction",
          " * of its own, made after the one before it. A file of records goes to the",
          " * route that takes one, which stores all of it or none.",
          " *",
        ]
      : []),
    " * `MAX_LISTS`: how many of those calls are for a list. A record is read by its",
    " * key, which a database answers from an index. A list is a page and a count",
    " * of every record it could hold, and either may be a read of the whole table.",
    " * So a query has few of them, room for what one screen lists, and they are",
    " * asked one after another (`createGraph`): at any moment a query asks a",
    " * database for what one request to the routes asks, a page and its count.",
    " * Asked together, the lists of one query took every connection a pool had,",
    " * and the routes waited behind them.",
    " *",
    " * `MAX_COST`: every field asked for counts one, and every fragment spread, for",
    " * each record it is asked of. A list counts each record of its page besides,",
    " * asked for or not, since the page is read either way. So a field asked for",
    " * twice, under another name or through a fragment, costs twice. It is the",
    ` * most records one request to the routes is handed (a list as a file, ${CSV_LIMIT.toLocaleString("en-US")}),`,
    ` * and ${CSV_LIMIT / MAX_LIMIT} fields of each record of the largest page.`,
    " *",
    " * `MAX_KEY`: the characters of a key a record is asked for by. One over this",
    " * names nothing (`keyed`). A key comes in a body here, and one variable may be",
    " * the key of every field a request names, each of which is on record with it:",
    " * this is what keeps one request from putting megabytes there.",
    ...(anyWrite
      ? [
          " *",
          " * `MAX_MATCH`: the characters of the version a write is held to (`ifMatch`). A",
          " * version is 18. What reads one takes time that grows as the square of a run",
          " * of blanks in it, so one over this is not read, and names no version.",
        ]
      : []),
    ...(isSubgraph
      ? [
          " *",
          " * `MAX_NAME`: the characters of a name a request gives a field of a record. It",
          " * is written in the answer once for every record it is asked of, so one as long",
          " * as a document has room for would be an answer of little else.",
        ]
      : []),
    " */",
    `export const MAX_DOCUMENT = ${GRAPH_LIMITS.document.toLocaleString("en-US").replaceAll(",", "_")};`,
    `export const MAX_DEPTH = ${GRAPH_LIMITS.depth};`,
    `export const MAX_CALLS = ${GRAPH_LIMITS.calls};`,
    `export const MAX_LISTS = ${GRAPH_LIMITS.lists};`,
    ...(anyWrite ? [`export const MAX_WRITES = ${GRAPH_LIMITS.writes};`] : []),
    `export const MAX_COST = ${GRAPH_LIMITS.cost.toLocaleString("en-US").replaceAll(",", "_")};`,
    `export const MAX_KEY = ${GRAPH_LIMITS.key.toLocaleString("en-US").replaceAll(",", "_")};`,
    ...(anyWrite
      ? [
          `export const MAX_MATCH = ${GRAPH_LIMITS.match.toLocaleString("en-US").replaceAll(",", "_")};`,
        ]
      : []),
    ...(isSubgraph ? [`export const MAX_NAME = ${GRAPH_LIMITS.name};`] : []),
    "",
    "// A page as the routes read `limit`: this many where none is asked for, and",
    "// this many at most. Here to count what a list costs before it is read.",
    `const DEFAULT_LIMIT = ${DEFAULT_LIMIT};`,
    `const MAX_LIMIT = ${MAX_LIMIT};`,
    "",
    ...sendsJsonLines,
    "",
    "/**",
    " * What a binding passes in place of a body it could not hand over: one the",
    " * request did not say was JSON and that was not read at all, one that is not",
    " * JSON, one over `MAX_BODY_BYTES`, and one that had not arrived when the",
    " * request ran out of time. The same four the routes pass their handlers, under",
    " * the same names, and answered with the same statuses and words.",
    " */",
    `export const UNSUPPORTED = Symbol(${tsString(UNSUPPORTED_ERROR)});`,
    `export const MALFORMED = Symbol("malformed");`,
    `export const TOO_LARGE = Symbol("too_large");`,
    `export const TIMED_OUT = Symbol("timed_out");`,
    "",
    "/** One thing wrong with a request, as the routes say one: where, and what. */",
    "export type GraphIssue = Readonly<{ path: string; message: string }>;",
    "",
    "/**",
    " * One error of an answer. `extensions` is what a route would have answered in",
    " * the same case, word for word: `error`, and the `issues` of a request that",
    " * could not be read. A client that knows the routes' answers knows these.",
    " */",
    "export type GraphError = Readonly<{",
    "message: string;",
    "locations?: readonly Readonly<{ line: number; column: number }>[];",
    "path?: readonly (string | number)[];",
    "extensions: Readonly<Record<string, unknown>>;",
    "}>;",
    "",
    "/**",
    ` * An answer, as data. 200 is a ${anyWrite ? "request" : "query"} that was run: \`data\`, and \`errors\` beside`,
    " * it for each field a handler refused, which is then null. Any other status",
    " * is a request nothing was run for, with the status a route answers the same",
    " * refusal with. `challenge` is what to come back with where a handler said the",
    " * caller could not be identified, and goes out as `WWW-Authenticate`.",
    " */",
    "export type GraphAnswer = Readonly<{",
    "status: 200 | 400 | 408 | 413 | 415 | 422;",
    "body: Readonly<{ data?: unknown; errors?: readonly GraphError[] }>;",
    "challenge?: string;",
    "}>;",
    "",
    "/**",
    " * A request, as a binding hands it over. `body` is the body as JSON, or one of",
    " * the four markers above.",
    ...(identifies
      ? [
          " * `who` finds out who sent it. It is asked once, and only for a query that",
          " * reaches something that asks. It rejects where that could not be found out,",
          " * and the request is then the binding's to fail.",
        ]
      : []),
    ...(keeps
      ? [
          " * `arrived` is how the request arrived, which goes on record with every",
          " * handler it asks.",
        ]
      : []),
    " */",
    "export type GraphRequest = Readonly<{",
    "body: unknown;",
    ...(identifies ? [`who: () => Promise<${CALLER_TYPE}>;`] : []),
    ...(keeps ? [`arrived: ${ARRIVED_TYPE};`] : []),
    "}>;",
    "",
    "// Built once, from the text a client is given. A schema that does not parse",
    "// fails here, when the service starts, and not at the first request.",
    isSubgraph
      ? "const schema = buildSchema(`${schemaText}\\n${federationText}`);"
      : "const schema = buildSchema(schemaText);",
    "",
    "// And held to the rules for a schema here, which the library otherwise does",
    "// as it checks the first query. What that check throws is taken for the",
    "// query's fault (`createGraph`), and a fault in the schema is this service's:",
    "// so it is found now, and the service does not start.",
    "assertValidSchema(schema);",
    "",
    ...(scalars.length === 0
      ? []
      : [
          "/**",
          " * What the schema's own scalars take: text, which is what a day and a point",
          " * in time are written as on the routes. Whether the text is a date is the",
          " * handler's to say, as it is of a parameter. Anything else is not one, and",
          " * is told to the library in the one way it hears it, by throwing: it catches",
          " * that, and the request is refused as a variable that does not fit, or as a",
          " * document that does not fit the schema.",
          " */",
          "const written = (value: unknown): string => {",
          `if (typeof value === "string") return value;`,
          "",
          `throw new TypeError("Not text");`,
          "};",
          "",
          "// The library builds a scalar the document declares as one that takes any",
          "// value at all, a list inside a list ten thousand deep among them, and the",
          "// document has no way to say otherwise. So each is told here, once, when the",
          "// module loads and before any request is read. It is the library's own",
          "// object that is written to, since the library has no other way to be told.",
          `[${scalars.map((name) => tsString(name)).join(", ")}].forEach((name) => {`,
          "const type = schema.getType(name);",
          "",
          "if (type instanceof GraphQLScalarType) {",
          "Object.assign(type, {",
          "parseValue: written,",
          "parseLiteral: (value: ValueNode): string =>",
          "written(value.kind === Kind.STRING ? value.value : undefined),",
          "});",
          "}",
          "});",
          "",
        ]),
    "// What a document is held to: the language's own rules, and one more that",
    "// refuses a query about the schema itself (`__schema`, `__type`).",
    "const RULES = [...specifiedRules, NoSchemaIntrospectionCustomRule];",
    "",
    "/** The resources a record can be read of, and those that can be listed, by their key in `Repositories`. */",
    `type Readable = ${union(readable.map((one) => one.name))};`,
    `type Listable = ${union(listable.map((one) => one.name))};`,
    ...(anyWrite
      ? [
          "/** And those that can be written. */",
          `type Writable = ${union(writable.map((one) => one.name))};`,
        ]
      : []),
    "",
    "/** A field of `Query`: which handler it asks, of which resource, and the type of the record. */",
    "type Root =",
    `| Readonly<{ operation: "read"; of: Readable; type: string }>`,
    `| Readonly<{ operation: "list"; of: Listable; type: string }>;`,
    "",
    "/** A field that answers the record another field points at: the field that holds the key, and whose `read` it asks. */",
    "type Follow = Readonly<{ by: string; of: Readable; type: string }>;",
    "",
    "// A `Map`, so that a field called `constructor` is looked for among these",
    "// names and nowhere else.",
    "const ROOTS: ReadonlyMap<string, Root> = new Map<string, Root>([",
    ...input.schema.query.flatMap((root) => {
      const of = byResource(root.resource);

      return of === undefined
        ? []
        : [
            `[${tsString(root.name)}, { operation: ${tsString(root.operation)}, of: ${tsString(of.name)}, type: ${tsString(root.resource)} }],`,
          ];
    }),
    "]);",
    "",
    ...(anyWrite
      ? [
          "/** A field of `Mutation`: which handler it asks, of which resource, and the type of the record. */",
          `type Write = Readonly<{ operation: ${union(WRITE_OPERATIONS)}; of: Writable; type: string }>;`,
          "",
          "/**",
          " * What the handlers of each resource take in place of a body that is over",
          " * `MAX_BODY_BYTES`: the mark a route hands them, which is each resource's own.",
          " * Nothing for a resource whose only write takes no input.",
          " */",
          "const OVER: Readonly<Record<Writable, symbol | undefined>> = {",
          ...writable.map((one) => `${key(one.name)}: ${overOf(one) ?? "undefined"},`),
          "};",
          "",
          "const WRITES: ReadonlyMap<string, Write> = new Map<string, Write>([",
          ...writable.flatMap((one) =>
            one.writes.map(
              (root) =>
                `[${tsString(root.name)}, { operation: ${tsString(root.operation)}, of: ${tsString(one.name)}, type: ${tsString(root.resource)} }],`,
            ),
          ),
          "]);",
          "",
        ]
      : []),
    ...(version === undefined
      ? []
      : [
          "/** What a record's version is asked for by, and the types that have it. */",
          `const VERSION = ${tsString(version.name)};`,
          `const VERSIONED: ReadonlySet<string> = new Set([${versioned.map((one) => tsString(one.type)).join(", ")}]);`,
          "",
          "/**",
          " * A record's version: the tag its handler makes of the same record and sends",
          " * as its `ETag`, made here by the same lines, since the handler of a list says",
          " * none. Handed back as `ifMatch`, it names this record as it was read.",
          " */",
          ...versionLines("unknown"),
          "",
        ]),
    ...(joins
      ? [
          "/** A type a gateway may ask a record of by its key: whose `read` answers, and the field the key is in. */",
          "type Entity = Readonly<{ of: Readable; by: string }>;",
          "",
          "const ENTITIES: ReadonlyMap<string, Entity> = new Map<string, Entity>([",
          ...entities.map(
            ({ type, of, by }) =>
              `[${tsString(type)}, { of: ${tsString(of)}, by: ${tsString(by)} }],`,
          ),
          "]);",
          "",
        ]
      : []),
    "// By the type the field is in, and then by its name.",
    "const FOLLOWS: ReadonlyMap<string, ReadonlyMap<string, Follow>> = new Map<",
    "string,",
    "ReadonlyMap<string, Follow>",
    ">([",
    ...[...new Set(input.schema.follows.map((follow) => follow.type))].map(
      (type) =>
        `[${tsString(type)}, new Map<string, Follow>([${input.schema.follows
          .filter((follow) => follow.type === type)
          .flatMap((follow) => {
            const of = byResource(follow.resource);

            return of === undefined
              ? []
              : [
                  `[${tsString(follow.name)}, { by: ${tsString(follow.by)}, of: ${tsString(of.name)}, type: ${tsString(follow.resource)} }]`,
                ];
          })
          .join(", ")}])],`,
    ),
    "]);",
    "",
    "/**",
    " * What each resource is called on record (the path its routes are under), and",
    " * whether its handlers ask who is calling.",
    " */",
    `const SERVED: Readonly<Record<Readable | Listable${anyWrite ? " | Writable" : ""}, Readonly<{ slug: string; guarded: boolean }>>> = {`,
    ...served.map(
      (one) =>
        `${key(one.name)}: { slug: ${tsString(one.resource.slug)}, guarded: ${String(one.guarded)} },`,
    ),
    "};",
    "",
    "/** What a handler answered, as much of it as is read here. */",
    "type Answered = Readonly<{ status: number; body?: unknown; challenge?: string }>;",
    "",
    "const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>",
    `typeof value === "object" && value !== null && !Array.isArray(value);`,
    "",
    ...(joins ? representations : []),
    "// ---- What a query costs ---------------------------------------------------------",
    "",
    "/**",
    " * What a walk of a document has found so far: `cost`, `calls` and `lists` as",
    " * `MAX_COST`, `MAX_CALLS` and `MAX_LISTS` count them, whether it went deeper",
    " * than `MAX_DEPTH` in fields, or in fragments written inside one another,",
    ...(isSubgraph
      ? [
          " * whether a field is asked for under a name it may not have (`misnamed`),",
          " * whether it asks the schema about itself, and whether it reaches a resource",
          " * that asks who is calling.",
        ]
      : [
          " * whether a field below `Query` is asked for under another name, whether it",
          " * asks the schema about itself, and whether it reaches a resource that asks",
          " * who is calling.",
        ]),
    ...(anyWrite ? [" *", " * `writes` is as `MAX_WRITES` counts them."] : []),
    " */",
    "type Sum = Readonly<{",
    "cost: number;",
    "calls: number;",
    "lists: number;",
    ...(anyWrite ? ["writes: number;"] : []),
    "deep: boolean;",
    "nested: boolean;",
    "renamed: boolean;",
    "inward: boolean;",
    "asks: boolean;",
    "}>;",
    "",
    "const NOTHING: Sum = {",
    "cost: 0,",
    "calls: 0,",
    "lists: 0,",
    ...(anyWrite ? ["writes: 0,"] : []),
    "deep: false,",
    "nested: false,",
    "renamed: false,",
    "inward: false,",
    "asks: false,",
    "};",
    "",
    "/**",
    ` * Where in the schema a selection is: the fields of \`Query\`${anyWrite ? " or of `Mutation`" : ""}, a`,
    " * page of so many records of a type, a record of a type, or a value inside a",
    " * record, which has no field that asks a handler.",
    ...(joins
      ? [
          " *",
          " * Or the records a gateway asked for, which are of several types, so many of",
          " * each. What is asked of one is asked inside a fragment that says of which.",
        ]
      : []),
    ...(isSubgraph
      ? [
          " *",
          " * A `part` is a value inside a record. Its fields are the record's own, and may",
          " * have another name as a record's may. Those of any other value may not.",
        ]
      : []),
    " */",
    "type Within =",
    `| Readonly<{ kind: "query" }>`,
    ...(anyWrite ? [`| Readonly<{ kind: "mutation" }>`] : []),
    `| Readonly<{ kind: "page"; of: string; many: number }>`,
    `| Readonly<{ kind: "record"; of: string }>`,
    ...(joins ? [`| Readonly<{ kind: "entities"; counts: ReadonlyMap<string, number> }>`] : []),
    ...(isSubgraph ? [`| Readonly<{ kind: "part" }>`] : []),
    `| Readonly<{ kind: "value" }>;`,
    "",
    ...(isSubgraph
      ? [
          "/**",
          " * What one place in the answer has been asked for so far: the name each field",
          " * is answered under, and the places below it, by the names they are under.",
          " *",
          " * A place and not a selection. Fields of one name are merged into one record,",
          " * from wherever in a document they are, so two selections that each give a field",
          " * one name may together give it two. They find each other here.",
          " *",
          " * Added to as the walk goes, and made for one walk: copied at each field, it",
          " * would be copied as many times as there are fields, and the work would be the",
          " * square of the walk. So a visit costs a look in each of two tables, whatever",
          " * they hold, and there are no more places than there are visits.",
          " */",
          "type Names = Readonly<{",
          "fields: Map<string, string>;",
          "// The second name of a field that may have two.",
          "besides: Map<string, string>;",
          "below: Map<string, Names>;",
          "}>;",
          "",
          "const unnamed = (): Names => ({ fields: new Map(), besides: new Map(), below: new Map() });",
          "",
          "/** The place under another by its name: the one there is, or a new one that is there from now on. */",
          "const placed = (names: Names, name: string): Names => {",
          "const place = names.below.get(name) ?? unnamed();",
          "",
          "names.below.set(name, place);",
          "",
          "return place;",
          "};",
          "",
        ]
      : []),
    "/**",
    " * Where a walk is: in which part of the schema, how many fields deep, of how",
    " * many records what it finds there is asked (one, or a page's worth below",
    " * `items`), inside how many fragments written where they stand since the",
    ...(isSubgraph
      ? [
          " * last field, inside which fragments that are spread, and what has been asked",
          " * for of the place in the answer it is at.",
        ]
      : [" * last field, and inside which fragments that are spread."]),
    " */",
    "type Place = Readonly<{",
    "within: Within;",
    "level: number;",
    "each: number;",
    "inline: number;",
    "open: readonly string[];",
    ...(isSubgraph ? ["names: Names;"] : []),
    "}>;",
    "",
    ...(joins
      ? [
          "/**",
          " * Where a fragment stands, by the type it is on. Among the records a gateway",
          " * asked for, one on a type is asked of the records of that type and no others.",
          " * It counts for one where there are none, since a selection that added nothing",
          " * to the count would be walked for nothing. Each type is a place of its own,",
          " * since no record is of two. Anywhere else a record is of one type already, and",
          " * a fragment changes nothing about where it is.",
          " */",
          "const among = (at: Place, condition: NamedTypeNode | undefined): Place => {",
          "const type = condition?.name.value;",
          "",
          `return at.within.kind !== "entities" || type === undefined || !ENTITIES.has(type)`,
          "? at",
          ": {",
          "...at,",
          `within: { kind: "record", of: type },`,
          "each: at.within.counts.get(type) ?? 1,",
          "names: placed(at.names, type),",
          "};",
          "};",
          "",
        ]
      : []),
    joins
      ? "/** What a walk of a document is told: its fragments by name, how many records a list field asks for, and which a gateway's does. */"
      : "/** What a walk of a document is told: its fragments by name, and how many records a list field asks for. */",
    "type Reading = Readonly<{",
    "fragments: ReadonlyMap<string, FragmentDefinitionNode>;",
    "many: (field: FieldNode) => number;",
    ...(joins ? ["represented: (field: FieldNode) => Represented;"] : []),
    "}>;",
    "",
    "/**",
    " * What a selection adds to what a walk has found. There is one count for the",
    " * whole walk, handed in and handed back: every selection visited adds to its",
    " * `cost`, one at the least, and none is visited once that is over",
    " * `MAX_COST`. So a document is walked for `MAX_COST` visits and one at the",
    " * most, however far its fragments would unfold and wherever in it they are",
    " * spread. It stops at `MAX_DEPTH` the same way, and goes no deeper than that",
    " * however deep the document does.",
    " *",
    " * It has to be the one count. Counted from nothing for each selection inside",
    " * another, a fragment that unfolds to just under the limit was walked once",
    " * for every level it was spread at before any of them added up to a refusal:",
    " * eight million visits for a document of 8,000 characters, from nobody in",
    " * particular, with every other request waiting for it.",
    " *",
    " * A fragment written where it stands (`... { }`) is no field, and so no",
    " * level of that depth. Those are counted apart, from the last field in, and",
    " * held to the same number. A document has room for about 1,600 of them",
    " * inside one another, and this walk, the one for the record, the look over",
    " * what a query hands on and the executor each go a call deeper for each.",
    " * Each of them ran out of stack on such a document where there was less of",
    " * it than a process has to begin with, the first with a third less, and",
    " * that was a failure of the service. Held to a number, none goes deeper",
    " * than a query that is run does, whatever is sent.",
    " *",
    " * A fragment that spreads itself, through others or not, is not followed a",
    " * second time: the rules a document is held to afterwards refuse it.",
    " */",
    "const selected = (",
    "set: SelectionSetNode | undefined,",
    "at: Place,",
    "reading: Reading,",
    "so: Sum,",
    "): Sum =>",
    "set === undefined",
    "? so",
    ": at.level > MAX_DEPTH",
    "? { ...so, deep: true }",
    ": set.selections.reduce<Sum>((found, selection) => {",
    "if (found.cost > MAX_COST || found.deep || found.nested) return found;",
    "",
    "// A fragment, spread or written where it stands, counts as a field does: one",
    "// for each record it is asked of.",
    "const counted: Sum = { ...found, cost: found.cost + at.each };",
    "",
    "// No `default` arm: a new kind of selection has to say what it costs.",
    "switch (selection.kind) {",
    "case Kind.FIELD:",
    "return fieldOf(selection, at, reading, found);",
    "case Kind.INLINE_FRAGMENT:",
    "return at.inline >= MAX_DEPTH",
    "? { ...counted, nested: true }",
    joins
      ? ": selected(selection.selectionSet, { ...among(at, selection.typeCondition), inline: at.inline + 1 }, reading, counted);"
      : ": selected(selection.selectionSet, { ...at, inline: at.inline + 1 }, reading, counted);",
    "case Kind.FRAGMENT_SPREAD: {",
    "const name = selection.name.value;",
    "const fragment = reading.fragments.get(name);",
    "",
    "return fragment === undefined || at.open.includes(name)",
    "? counted",
    ": selected(",
    "fragment.selectionSet,",
    joins
      ? "{ ...among(at, fragment.typeCondition), open: [...at.open, name] },"
      : "{ ...at, open: [...at.open, name] },",
    "reading,",
    "counted,",
    ");",
    "}",
    "}",
    "}, so);",
    "",
    ...(isSubgraph
      ? [
          "/**",
          " * Whether a field is asked for under a name it may not have.",
          " *",
          " * Below `Query` no field takes an argument, so the same field under a second",
          " * name can only be the same value again: one large value, asked for under a",
          " * thousand names, would be an answer a thousand times its size from one",
          " * record. A gateway passes on the names its own caller gave, so a field of a",
          " * record may have another name, and may have one: the first it is asked for",
          " * under in a place is the one it has there. Its length is held to `MAX_NAME`.",
          " *",
          joins
            ? " * A record's key and `__typename` may have two names: a gateway"
            : " * `__typename` may have two names: a gateway",
          joins
            ? " * asks for both of every record, beside whatever its caller called them. That is"
            : " * asks for it of every record, beside whatever its caller called it. That is",
          " * the value twice at the most, since a third name is refused.",
          " *",
          " * A field written with its own name for an alias (`total: total`) is not renamed.",
          " *",
          " * The fields of a page, of `_service`, and of a record whose type is not said",
          " * yet keep their names, which no gateway has a reason to change. So does",
          " * `_service`, a field of `Query` that takes no argument: under another name it is",
          " * the whole schema again, to anybody who asks.",
          " */",
          "const misnamed = (field: FieldNode, { within, names }: Place): boolean => {",
          "const name = field.name.value;",
          "const given = field.alias?.value;",
          "",
          "// No `default` arm: a new place in the schema has to say what names it takes.",
          "switch (within.kind) {",
          `case "query":`,
          ...(anyWrite ? [`case "mutation":`] : []),
          `return given !== undefined && given !== name && name === "_service";`,
          `case "record":`,
          `case "part": {`,
          "const under = given ?? name;",
          "const long = under !== name && under.length > MAX_NAME;",
          "const first = names.fields.get(name) ?? under;",
          "",
          "names.fields.set(name, first);",
          "",
          "if (first === under) return long;",
          joins
            ? `if (name !== "__typename" && !(within.kind === "record" && ENTITIES.get(within.of)?.by === name)) return true;`
            : `if (name !== "__typename") return true;`,
          "",
          "const second = names.besides.get(name) ?? under;",
          "",
          "names.besides.set(name, second);",
          "",
          "return second !== under || long;",
          "}",
          `case "page":`,
          ...(joins ? [`case "entities":`] : []),
          `case "value":`,
          "return given !== undefined && given !== name;",
          "}",
          "};",
          "",
        ]
      : []),
    "/**",
    " * What one field adds, with everything under it.",
    " *",
    ...(isSubgraph
      ? [
          " * One that is asked for under a name it may not have is counted like any other",
          " * and refused besides (`misnamed`).",
        ]
      : [
          " * Below `Query` no field takes an argument, so the same field under another",
          " * name can only be the same value again: one large value, asked for under a",
          " * thousand names, would be an answer a thousand times its size from one",
          " * record. It is counted like any field and refused besides (`renamed`).",
        ]),
    " *",
    " * A field of `Query` may have another name, since it takes arguments and two",
    " * of one name are two questions. So one record can be asked for under as many",
    " * names as there are reads (`MAX_CALLS`), and is then answered that many",
    " * times, though it is read once. That is bounded and not refused: a page of",
    " * as many records answers as much on the routes, and so does a page whose",
    " * records all point at one, with no name changed.",
    ...(anyWrite
      ? [
          " *",
          " * Nor is one of `Mutation` refused, for the reason a field of `Query` is not:",
          " * two creates in one request are one field twice.",
        ]
      : []),
    " */",
    "const fieldOf = (field: FieldNode, at: Place, reading: Reading, so: Sum): Sum => {",
    "const name = field.name.value;",
    "const { within, each } = at;",
    "// The field itself, for each record it is asked of.",
    "const own: Sum = {",
    "...so,",
    "cost: so.cost + each,",
    isSubgraph
      ? "renamed: so.renamed || misnamed(field, at),"
      : `renamed: so.renamed || (within.kind !== "query"${anyWrite ? ` && within.kind !== "mutation"` : ""} && field.alias !== undefined),`,
    "};",
    "// What is under it: in which part of the schema, and of how many records.",
    "const below = (inside: Within, found: Sum, of: number = each): Sum =>",
    "selected(",
    "field.selectionSet,",
    isSubgraph
      ? "{ ...at, within: inside, level: at.level + 1, each: of, inline: 0, names: field.selectionSet === undefined ? at.names : placed(at.names, field.alias?.value ?? name) },"
      : "{ ...at, within: inside, level: at.level + 1, each: of, inline: 0 },",
    "reading,",
    "found,",
    ");",
    "",
    "// No `default` arm: a new place in the schema has to say what its fields cost.",
    "switch (within.kind) {",
    `case "query": {`,
    ...(joins
      ? [
          `if (name === "_entities") {`,
          "const { many, counts, asks } = reading.represented(field);",
          "",
          "// One `read` for each, whether or not it names a record there is. And one of",
          "// `cost` for each, here and not for what is asked of it: reading the list is",
          "// work whatever is under the field, and under it there may be nothing.",
          "return below(",
          `{ kind: "entities", counts },`,
          "{",
          "...own,",
          "cost: own.cost + each * many,",
          "calls: own.calls + each * many,",
          "asks: own.asks || asks,",
          "},",
          "each * Math.max(many, 1),",
          ");",
          "}",
          "",
        ]
      : []),
    "const root = ROOTS.get(name);",
    "",
    "if (root === undefined) {",
    "return below(",
    `{ kind: "value" },`,
    `{ ...own, inward: own.inward || name === "__schema" || name === "__type" },`,
    ");",
    "}",
    "",
    "const asks = own.asks || SERVED[root.of].guarded;",
    "",
    `if (root.operation === "read") {`,
    `return below({ kind: "record", of: root.type }, { ...own, calls: own.calls + each, asks });`,
    "}",
    "",
    "const many = reading.many(field);",
    "",
    "// The page is read whether or not its records are asked for.",
    "return below(",
    `{ kind: "page", of: root.type, many },`,
    "{",
    "...own,",
    "cost: own.cost + each * many,",
    "calls: own.calls + each,",
    "lists: own.lists + each,",
    "asks,",
    "},",
    ");",
    "}",
    ...(anyWrite
      ? [
          `case "mutation": {`,
          "const write = WRITES.get(name);",
          "",
          "return write === undefined",
          `? below({ kind: "value" }, own)`,
          ": below(",
          `{ kind: "record", of: write.type },`,
          "{",
          "...own,",
          "calls: own.calls + each,",
          "writes: own.writes + each,",
          "asks: own.asks || SERVED[write.of].guarded,",
          "},",
          ");",
          "}",
        ]
      : []),
    `case "page":`,
    `return name === "items"`,
    `? below({ kind: "record", of: within.of }, own, each * within.many)`,
    `: below({ kind: "value" }, own);`,
    ...(anyRead
      ? [
          `case "record": {`,
          ...versionCost,
          "const follow = FOLLOWS.get(within.of)?.get(name);",
          "",
          "return follow === undefined",
          `? below({ kind: "${inside}" }, own)`,
          ": below(",
          `{ kind: "record", of: follow.type },`,
          "{ ...own, calls: own.calls + each, asks: own.asks || SERVED[follow.of].guarded },",
          ");",
          "}",
        ]
      : [
          ...(versionCost.length === 0 ? [`case "record":`] : [`case "record": {`, ...versionCost]),
          "// No resource of this project has a `read`, so no field answers the record",
          "// another points at, and every field of a record is a value.",
          `return below({ kind: "${inside}" }, own);`,
          ...(versionCost.length === 0 ? [] : ["}"]),
        ]),
    ...(isSubgraph ? [`case "part":`, `return below({ kind: "part" }, own);`] : []),
    ...(joins
      ? [
          `case "entities":`,
          "// Outside a fragment that says which type, `__typename` is all there is.",
        ]
      : []),
    `case "value":`,
    `return below({ kind: "value" }, own);`,
    "}",
    "};",
    "",
    "/**",
    " * How many records a page is, as the handlers read `limit`: a whole number",
    " * from 1 to `MAX_LIMIT`, and `DEFAULT_LIMIT` for anything that is not one.",
    " */",
    "const paged = (asked: number): number =>",
    "Number.isSafeInteger(asked) && asked >= 0",
    "? Math.min(Math.max(asked, 1), MAX_LIMIT)",
    ": DEFAULT_LIMIT;",
    "",
    "/**",
    " * How many records a list field asks for, read from its `limit` as the",
    " * document and the variables give it, before either is checked. Whatever",
    " * cannot be read as a number counts as the largest page: such a request is",
    " * refused when it is checked, and until then it is not given the benefit.",
    " */",
    "const manyOf = (",
    "field: FieldNode,",
    "variables: Readonly<Record<string, unknown>>,",
    "defaults: ReadonlyMap<string, ValueNode>,",
    "): number => {",
    `const value = field.arguments?.find((argument) => argument.name.value === "limit")?.value;`,
    "const literal = (given: ValueNode | undefined): number =>",
    "given === undefined || given.kind === Kind.NULL",
    "? DEFAULT_LIMIT",
    ": given.kind === Kind.INT",
    "? paged(Number(given.value))",
    ": MAX_LIMIT;",
    "",
    "if (value?.kind !== Kind.VARIABLE) return literal(value);",
    "",
    "const name = value.name.value;",
    "",
    "// A variable that was not sent is its default, where it declares one.",
    "if (!Object.hasOwn(variables, name)) return literal(defaults.get(name));",
    "",
    "const sent = variables[name];",
    "",
    `return sent === null ? DEFAULT_LIMIT : typeof sent === "number" ? paged(sent) : MAX_LIMIT;`,
    "};",
    "",
    "/** What is over a limit, said as the routes say what is wrong with a request, or nothing. */",
    "const overOf = (sum: Sum): GraphIssue | undefined =>",
    "sum.inward",
    `? { path: "query", message: "Asks the schema about itself, which this service does not answer" }`,
    ": sum.deep",
    `? { path: "query", message: \`Goes more than \${MAX_DEPTH} fields deep\` }`,
    ": sum.nested",
    "? {",
    `path: "query",`,
    `message: \`Has more than \${MAX_DEPTH} fragments written inside one another\`,`,
    "}",
    ": sum.renamed",
    "? {",
    `path: "query",`,
    isSubgraph
      ? "message: `Gives a field a name it may not have: _service, what it answers and the fields of a page keep their own, and a field of a record is asked for under one name alone, of at most ${MAX_NAME} characters, or its key and __typename under two`,"
      : `message: ${tsString(
          anyWrite
            ? "Asks for a field below Query or Mutation under another name, which only a field of theirs may be"
            : "Asks for a field below Query under another name, which only a field of Query may be",
        )},`,
    "}",
    ": sum.cost > MAX_COST",
    "? {",
    `path: "query",`,
    `message: \`Asks for more than \${MAX_COST} fields in all, counting each for every record it is asked of\`,`,
    "}",
    ...(anyWrite
      ? [
          ": sum.writes > MAX_WRITES",
          "? {",
          `path: "query",`,
          `message: \`Asks for more than \${MAX_WRITES} writes, which are made one after another\`,`,
          "}",
        ]
      : []),
    ": sum.lists > MAX_LISTS",
    "? {",
    `path: "query",`,
    `message: \`Asks for more than \${MAX_LISTS} lists, which are read one after another\`,`,
    "}",
    ": sum.calls > MAX_CALLS",
    "? {",
    `path: "query",`,
    `message: \`Asks for more than \${MAX_CALLS} reads, counting one for every record that points at another${version === undefined ? "" : ` and one for every ${version.name}`}${joins ? " and one for every representation" : ""}\`,`,
    "}",
    ": undefined;",
    "",
    ...(anyRead || keeps || anyWrite
      ? [
          "/**",
          " * A key as a handler is asked by it. One longer than `MAX_KEY` is cut there",
          " * and ended with U+0000, which no key holds: every handler says of such a",
          " * key that it names nothing, once it has asked who is calling, and asks",
          " * storage nothing. Cut and left at that, it would be some other key, and",
          " * might name a record.",
          " */",
          "const keyed = (key: string): string =>",
          "key.length > MAX_KEY ? `${key.slice(0, MAX_KEY)}\\u0000` : key;",
          "",
        ]
      : []),
    ...(anyWrite
      ? [
          "/**",
          " * The version a write is held to, as a handler is handed the `If-Match` of a",
          " * request, or nothing where none was sent. One longer than `MAX_MATCH` is cut",
          " * and ended with U+0000, which no version holds: the handler reads it as one",
          " * that names no version, and writes nothing.",
          " */",
          "const matched = (sent: unknown): string | undefined =>",
          `typeof sent !== "string"`,
          "? undefined",
          ": sent.length > MAX_MATCH",
          "? `${sent.slice(0, MAX_MATCH)}\\u0000`",
          ": sent;",
          "",
          "/**",
          " * How much of `left` is left once a value is written out, in characters and",
          " * near enough, and under nothing once it is more than that. An input is",
          " * measured before it is handed on, since a request is held to its length",
          " * as it was sent and a document may name one variable thousands of times:",
          " * a list of one text of fifty thousand characters, named four thousand",
          " * times, is two hundred million characters that were never sent. A text",
          " * is counted by its length without being read, so what is named again",
          " * costs nothing to count, and nothing below a value is looked at once the",
          " * count is over.",
          " */",
          "const leftOf = (value: unknown, left: number): number =>",
          "left < 0",
          "? left",
          `: typeof value === "string"`,
          "? left - value.length - 2",
          ": Array.isArray(value)",
          "? value.reduce<number>((rest, item) => leftOf(item, rest - 1), left - 2)",
          `: typeof value === "object" && value !== null`,
          "? Object.entries(value).reduce(",
          "(rest, [name, held]) => leftOf(held, rest - name.length - 4),",
          "left - 2,",
          ")",
          ": left - 8;",
          "",
          "/**",
          " * An input as the values a body of JSON would have held, which is what a",
          " * handler judges: the library makes an input of objects of its own kind.",
          " * Made value by value and not by writing it out as JSON and reading that:",
          " * JSON has no way to write a number that is not finite and writes null for",
          " * one, so `amount: 1e999`, which the library reads as a number, blanked a",
          " * field that the route refuses the same number for.",
          " */",
          "const plain = (value: unknown): unknown =>",
          "Array.isArray(value)",
          "? value.map(plain)",
          `: typeof value === "object" && value !== null`,
          "? Object.fromEntries(Object.entries(value).map(([name, held]) => [name, plain(held)]))",
          ": value;",
          "",
        ]
      : []),
    ...(keeps ? forTheRecord(keptReads, anyWrite, joins) : []),
    ...(keeps
      ? [
          "/**",
          " * An entry for a request no handler was asked, with its parts in the order a",
          " * handler's own entries have them: what was asked for, of which record, by",
          " * whom where the resource asks, what it was answered with, and how the",
          " * request arrived.",
          " */",
          `const entryOf = (asked: Asked, ${identifies ? `caller: ${CALLER_TYPE} | undefined, ` : ""}status: number, arrived: ${ARRIVED_TYPE}): ${AUDIT_ENTRY_TYPE} => ({`,
          "resource: asked.slug,",
          "operation: asked.operation,",
          "...(asked.key === undefined ? {} : { key: asked.key }),",
          ...(identifies ? ["...(asked.guarded && caller !== undefined ? { caller } : {}),"] : []),
          "status,",
          "...arrived,",
          "});",
          "",
        ]
      : []),
    "// ---- A request, read -------------------------------------------------------------",
    "",
    "/** An answer to a request nothing was run for: one error, with the words a route answers the same refusal with. */",
    "const refused = (",
    `status: Exclude<GraphAnswer["status"], 200>,`,
    "message: string,",
    "extensions: Readonly<Record<string, unknown>>,",
    `locations?: GraphError["locations"],`,
    "): GraphAnswer => ({",
    "status,",
    "body: {",
    "errors: [{ message, ...(locations === undefined ? {} : { locations }), extensions }],",
    "},",
    "});",
    "",
    "/** A request that could not be read as one this answers: 422 and its issues, as a route says them. */",
    `const invalid = (issues: readonly GraphIssue[], locations?: GraphError["locations"]): GraphAnswer =>`,
    "refused(",
    "422,",
    `issues.map((issue) => (issue.path === "" ? issue.message : \`\${issue.path}: \${issue.message}\`)).join("; "),`,
    `{ error: "invalid", issues },`,
    "locations,",
    ");",
    "",
    "const NOT_SAID_JSON = refused(",
    "415,",
    `${jsonText(`The body was not read: the request's Content-Type does not say it is one this takes. Send the query as JSON, with Content-Type: ${JSON_MEDIA_TYPE}.`)},`,
    "{",
    `error: ${tsString(UNSUPPORTED_ERROR)},`,
    `message: ${jsonText(`The body was not read: the request's Content-Type does not say it is one this takes. Send the query as JSON, with Content-Type: ${JSON_MEDIA_TYPE}.`)},`,
    "},",
    ");",
    `const OUT_OF_TIME = refused(408, "The body had not arrived when the request ran out of time.", {`,
    `error: "timed_out",`,
    "});",
    "const OVER_LIMIT = refused(413, `The body is over ${MAX_BODY_BYTES} bytes.`, {",
    `error: "too_large",`,
    "});",
    `const NOT_JSON = refused(400, "The body is not JSON.", { error: "malformed" });`,
    "",
    "/** The three things a request may say, and one more that clients send and nothing here reads. */",
    `const SAID = ["query", "variables", "operationName", "extensions"];`,
    "",
    "/**",
    " * How many names a request does not have are said back to it. After that",
    " * many, only how many more there were.",
    " *",
    " * A name is said twice in an answer, in the message and among the issues,",
    " * with this service's words about it each time: some ninety bytes for a name",
    " * of one. A body of nothing but short names was then answered with ten times",
    " * what was sent, a megabyte for the hundred thousand bytes a body may be. With",
    " * a bound, an answer is twice the names it says back and under two thousand",
    " * bytes more, however many there were.",
    " *",
    " * The bound is twice the names a request has. A client that sends more wrong",
    " * names than there are right ones is not one that mistyped a name, and is",
    " * told enough by the first of them.",
    " */",
    `const NAMED_BACK = ${NAMED_BACK};`,
    "",
    "type Sent =",
    "| Readonly<{",
    `kind: "read";`,
    "query: string;",
    "variables: Readonly<Record<string, unknown>>;",
    "operationName?: string;",
    "}>",
    `| Readonly<{ kind: "refused"; issues: readonly GraphIssue[] }>;`,
    "",
    "/**",
    " * A body as a request: one query, the values of its variables, and which",
    " * operation of the document to run. A list is refused, which is how several",
    " * queries are sent as one request: each would be held to the limits alone,",
    " * and together they are what the limits are there to stop. A name the request",
    " * does not have is refused too, and not passed over: `variable` for",
    " * `variables` would run the query with none. The first `NAMED_BACK` of them are",
    " * said back, and of the rest only how many.",
    " */",
    "const sentOf = (body: unknown): Sent => {",
    "if (Array.isArray(body)) {",
    "return {",
    `kind: "refused",`,
    `issues: [{ path: "", message: "A list of queries: one request is one query" }],`,
    "};",
    "}",
    "if (!isRecord(body)) {",
    "return {",
    `kind: "refused",`,
    `issues: [{ path: "", message: "Must be an object that holds a query" }],`,
    "};",
    "}",
    "",
    "const { query, variables, operationName } = body;",
    "const unknown = Object.keys(body).filter((name) => !SAID.includes(name));",
    "const issues: readonly GraphIssue[] = [",
    "...unknown",
    ".slice(0, NAMED_BACK)",
    `.map((name) => ({ path: name, message: "Not something a request here has" })),`,
    "...(unknown.length > NAMED_BACK",
    "? [",
    "{",
    `path: "",`,
    "message: `${unknown.length - NAMED_BACK} more not named here: only the first ${NAMED_BACK} names a request does not have are listed`,",
    "},",
    "]",
    ": []),",
    `...(typeof query !== "string"`,
    `? [{ path: "query", message: "Must be text: a GraphQL document" }]`,
    ": query.length > MAX_DOCUMENT",
    `? [{ path: "query", message: \`Must be at most \${MAX_DOCUMENT} characters\` }]`,
    ": []),",
    "...(variables === undefined || variables === null || isRecord(variables)",
    "? []",
    `: [{ path: "variables", message: "Must be an object: a value for each variable, by name" }]),`,
    `...(operationName === undefined || operationName === null || typeof operationName === "string"`,
    "? []",
    `: [{ path: "operationName", message: "Must be text: the name of an operation of the document" }]),`,
    "];",
    "",
    `return issues.length > 0 || typeof query !== "string"`,
    `? { kind: "refused", issues }`,
    ": {",
    `kind: "read",`,
    "query,",
    "variables: isRecord(variables) ? variables : {},",
    `...(typeof operationName === "string" ? { operationName } : {}),`,
    "};",
    "};",
    "",
    "/**",
    " * A query's text as a document, or the answer to one that is not GraphQL. What",
    " * the parser says of it names nothing of the schema, which it has not seen,",
    " * and so only where is passed on: the sentence is this module's own.",
    " */",
    "const documentOf = (",
    "query: string,",
    `): Readonly<{ kind: "read"; document: DocumentNode }> | Readonly<{ kind: "refused"; answer: GraphAnswer }> => {`,
    "try {",
    `return { kind: "read", document: parse(query) };`,
    "} catch (cause) {",
    "return {",
    `kind: "refused",`,
    "answer: refused(",
    "400,",
    `"The query is not a GraphQL document.",`,
    `{ error: "malformed" },`,
    "cause instanceof GraphQLError ? cause.locations : undefined,",
    "),",
    "};",
    "}",
    "};",
    "",
    "/** The one operation a request runs: the one it names, or the only one the document has. */",
    "const operationOf = (",
    "document: DocumentNode,",
    "name: string | undefined,",
    `): Readonly<{ kind: "read"; operation: OperationDefinitionNode }> | Readonly<{ kind: "refused"; issue: GraphIssue }> => {`,
    "const operations = document.definitions.flatMap((definition) =>",
    "definition.kind === Kind.OPERATION_DEFINITION ? [definition] : [],",
    ");",
    "const named = operations.filter((operation) => operation.name?.value === name);",
    "const [operation, ...others] = name === undefined ? operations : named;",
    "",
    "if (operation === undefined || others.length > 0) {",
    "return {",
    `kind: "refused",`,
    "issue: {",
    `path: "operationName",`,
    "message:",
    "operations.length === 0",
    `? "The document has no operation to run"`,
    ": name === undefined",
    `? "Must name one operation, where the document has several"`,
    `: "Must name one operation of the document, and names none or several",`,
    "},",
    "};",
    "}",
    "",
    anyWrite
      ? "return operation.operation !== OperationTypeNode.SUBSCRIPTION"
      : "return operation.operation === OperationTypeNode.QUERY",
    `? { kind: "read", operation }`,
    ": {",
    `kind: "refused",`,
    "issue: {",
    `path: "query",`,
    `message: ${tsString(
      anyWrite
        ? "Only a query or a mutation is answered here: nothing is followed over GraphQL"
        : "Only a query is answered here: nothing is changed or followed over GraphQL",
    )},`,
    "},",
    "};",
    "};",
    "",
    "// ---- A list, asked as the routes ask it -------------------------------------------",
    "",
    "/** The ways a filter narrows by a field, and what each adds to the field's name as a parameter of the routes. */",
    "const WAYS = [",
    `["is", ""],`,
    `["from", ".from"],`,
    `["to", ".to"],`,
    `["contains", ".contains"],`,
    "] as const;",
    "",
    "/**",
    " * A value a list is narrowed by, as the text the routes take it as. Whether",
    " * it is one the field can hold is the handler's to say, as it is of a",
    " * parameter. A filter's values are text, numbers and yes or no, and the",
    " * schema has let through nothing else by the time one is read here. Should",
    " * it ever, that is said as text nothing holds and is not walked to be said",
    " * some other way: a value of a request may be nested deeper than a walk of",
    " * it can go.",
    " */",
    "const textOf = (value: unknown): string =>",
    `typeof value === "string"`,
    "? value",
    `: typeof value === "number" || typeof value === "boolean"`,
    "? String(value)",
    `: "\\u0000";`,
    "",
    "/**",
    " * A `filter` as the parameters the routes narrow a list by, and what is wrong",
    " * with it that the routes have no parameter to be told by: a field given with",
    " * nothing in it. Refused, since it would narrow nothing and look as if it had.",
    " */",
    "const narrowedBy = (",
    "filter: unknown,",
    "): Readonly<{",
    "pairs: readonly (readonly [string, string])[];",
    "empty: readonly string[];",
    "issues: readonly GraphIssue[];",
    "}> => {",
    "const read = Object.entries(isRecord(filter) ? filter : {})",
    ".filter(([, by]) => by !== undefined && by !== null)",
    ".map(([field, by]) => ({",
    "field,",
    "pairs: WAYS.flatMap(([way, suffix]): readonly (readonly [string, string])[] => {",
    "const value = isRecord(by) && Object.hasOwn(by, way) ? by[way] : undefined;",
    "",
    "return value === undefined || value === null ? [] : [[`${field}${suffix}`, textOf(value)]];",
    "}),",
    "}));",
    "",
    "return {",
    "pairs: read.flatMap((one) => one.pairs),",
    "empty: read.flatMap((one) => (one.pairs.length === 0 ? [one.field] : [])),",
    "issues: read.flatMap((one) =>",
    "one.pairs.length === 0",
    `? [{ path: \`filter.\${one.field}\`, message: "Given with nothing in it, which narrows nothing" }]`,
    ": [],",
    "),",
    "};",
    "};",
    "",
    "/**",
    " * A list field's arguments as the query of the address a route would have",
    " * been asked at: the same names, so the handler reads them as it reads a",
    " * request's, clamps `limit` as it does there, and refuses what it refuses there.",
    " */",
    "const queryOf = (",
    "args: Readonly<Record<string, unknown>>,",
    "pairs: readonly (readonly [string, string])[],",
    "): string => {",
    "const { sort, limit, offset, after } = args;",
    "",
    "const said: readonly (readonly [string, string])[] = [",
    "...pairs,",
    `...(isRecord(sort) && typeof sort.by === "string"`,
    `? [["sort", \`\${sort.descending === true ? "-" : ""}\${sort.by}\`] as const]`,
    ": []),",
    `...(typeof limit === "number" ? [["limit", String(limit)] as const] : []),`,
    `...(typeof offset === "number" ? [["offset", String(offset)] as const] : []),`,
    `...(typeof after === "string" ? [["after", after] as const] : []),`,
    "];",
    "",
    "return new URLSearchParams(",
    "said.map(([name, value]): [string, string] => [name, value]),",
    ").toString();",
    "};",
    "",
    "/**",
    " * The query a list is asked with so that its handler refuses it: one field of",
    " * its filter, named twice. A handler refuses a parameter given twice whatever",
    " * is in it, and a name it does not have the same way, and it does so where it",
    " * refuses anything of a query: after it has asked who is calling and whether",
    " * they may list, and before it reads storage. So a filter that is refused here",
    " * is refused in the handler's order, and put on record by the handler, once.",
    " */",
    "const refusedBy = (field: string): string =>",
    "new URLSearchParams([",
    `[field, ""],`,
    `[field, ""],`,
    "]).toString();",
    "",
    "// ---- What the handlers said, as an answer -----------------------------------------",
    "",
    "/**",
    " * What marks an error as one made here, and holds what to come back with",
    " * where it was a 401: a handler's refusal, or a value that is held and is not",
    " * what the schema says its field holds. An error without it is one nothing",
    " * here made: a failure, which is not answered as either.",
    " */",
    `const REFUSED = Symbol("refused");`,
    "",
    "/** What a refusal says in an answer, by the status a route answers it with. */",
    "const SENTENCES: ReadonlyMap<number, string> = new Map([",
    `[401, "Not answered: the service could not identify who is asking."],`,
    `[403, "Not answered: this is not open to whoever is asking."],`,
    `[422, "Not answered: what was asked for could not be read."],`,
    "]);",
    "",
    "/**",
    " * A handler's refusal as the error of the field that asked it: the handler's",
    " * own body under `extensions`, word for word. It is returned to the executor",
    " * and not thrown, which is how a field says it has an error and no value.",
    " */",
    anyWrite
      ? "const problemOf = (answer: Answered, said = SENTENCES.get(answer.status)): GraphQLError =>"
      : "const problemOf = (answer: Answered): GraphQLError =>",
    anyWrite
      ? `new GraphQLError(said ?? "Not answered.", {`
      : `new GraphQLError(SENTENCES.get(answer.status) ?? "Not answered.", {`,
    "extensions: {",
    "...(isRecord(answer.body) ? answer.body : {}),",
    `[REFUSED]: answer.challenge ?? "",`,
    "},",
    "});",
    "",
    "/**",
    " * A record a handler answered, or what stands for it: null where there is none",
    " * of that key and where there is one that is not the caller's, which the",
    " * handler answers alike (404), and the error of any other refusal.",
    " */",
    "const recordOf = (answer: Answered): unknown =>",
    "answer.status === 200 ? answer.body : answer.status === 404 ? null : problemOf(answer);",
    "",
    ...(anyWrite
      ? [
          "/** What a refused write says, by the status a route answers it with. */",
          "const UNWRITTEN: ReadonlyMap<number, string> = new Map([",
          `[401, "Not written: the service could not identify who is asking."],`,
          `[403, "Not written: this is not open to whoever is asking."],`,
          `[409, "Not written: it does not go with what is held now."],`,
          `[412, "Not written: the record has changed since the version that was named."],`,
          `[413, "Not written: what was sent is more than this takes."],`,
          `[422, "Not written: what was sent is not what this takes."],`,
          "]);",
          "",
          "/**",
          " * What a handler that writes answered, as its field answers it: the record it",
          " * stored, true for one it removed, null where there is no such record or it is",
          " * not the caller's to read, and the error of a refusal. Any other status is one",
          " * no write here is answered with, and so a failure of this service.",
          " */",
          "const writtenOf = (answer: Answered): unknown => {",
          "if (answer.status === 200 || answer.status === 201) return answer.body;",
          "if (answer.status === 204) return true;",
          "if (answer.status === 404) return null;",
          "",
          "const said = UNWRITTEN.get(answer.status);",
          "",
          "if (said === undefined) {",
          "throw new Error(`A handler answered a mutation ${answer.status}, which none is answered.`);",
          "}",
          "",
          "return problemOf(answer, said);",
          "};",
          "",
        ]
      : []),
    "/**",
    " * What the library read off something, or that it could not. It says it",
    " * cannot by throwing, and this is where that is made a value to switch on.",
    " */",
    "type Tried<T> =",
    `| Readonly<{ kind: "read"; value: T }>`,
    `| Readonly<{ kind: "unread"; locations: GraphError["locations"] }>;`,
    "",
    "const tried = <T>(read: () => T): Tried<T> => {",
    "try {",
    `return { kind: "read", value: read() };`,
    "} catch (error) {",
    "return {",
    `kind: "unread",`,
    "locations: error instanceof GraphQLError ? error.locations : undefined,",
    "};",
    "}",
    "};",
    "",
    "/**",
    " * Whether a variable holds, where the schema takes an `ID`, a whole number",
    " * that is not read as itself. A number past 2^53 is read as the nearest one",
    " * there is, and its digits would name another record than the one that was",
    " * asked for: one that may be there, to be read or removed. So it is refused as",
    " * a variable that does not fit, and its sender writes the key as text, or in",
    " * the document, where a number is its digits. Follows the type and not the",
    " * value, so it goes no deeper than the schema does.",
    " */",
    "const roundedIn = (type: GraphQLType | undefined, value: unknown): boolean =>",
    "type === undefined || value === null || value === undefined",
    "? false",
    ": isNonNullType(type)",
    "? roundedIn(type.ofType, value)",
    ": isListType(type)",
    "? (Array.isArray(value) ? value : [value]).some((item) => roundedIn(type.ofType, item))",
    ": isInputObjectType(type)",
    "? isRecord(value) &&",
    "Object.entries(type.getFields()).some(",
    "([name, field]) => Object.hasOwn(value, name) && roundedIn(field.type, value[name]),",
    ")",
    `: type.name === "ID" &&`,
    `typeof value === "number" &&`,
    "Number.isInteger(value) &&",
    "!Number.isSafeInteger(value);",
    "",
    "/**",
    " * Whether a value that is held can be answered as what the schema says its",
    " * field holds: something where the schema says there always is, a list where",
    " * it says a list, and a value its type can write out, as an enum can only",
    " * the ones it names. A record is looked at no further than that it is one:",
    " * each of its fields is asked this in its turn.",
    " */",
    "const fits = (type: GraphQLOutputType, value: unknown): boolean => {",
    "if (isNonNullType(type)) return value !== undefined && value !== null && fits(type.ofType, value);",
    "if (value === undefined || value === null) return true;",
    "if (isListType(type)) return Array.isArray(value) && value.every((one) => fits(type.ofType, one));",
    "if (!isLeafType(type)) return isRecord(value);",
    "",
    "const written = tried((): unknown => type.serialize(value));",
    "",
    `return written.kind === "read" && written.value !== undefined && written.value !== null;`,
    "};",
    "",
    "/**",
    " * A value as its field answers it: itself, or where it is not what the",
    " * schema says the field holds, an error in its place. A route hands such a",
    " * value over as it is held, having nothing to hold it to. A query cannot,",
    " * and what the library does with one is fail, which would be the whole",
    " * request failed, by a caller who sent nothing wrong, for one value that",
    " * storage holds. So the field says so, the rest of the query is answered,",
    " * and what the handlers put on record of it stands. Where the schema says the",
    " * field always holds something, the record it is a field of is null with it,",
    " * and so on up to the first field that may be: that is the language's rule.",
    " */",
    "const fitted = (type: GraphQLOutputType, value: unknown): unknown =>",
    "fits(type, value)",
    "? value",
    `: new GraphQLError("Not answered: what is held here is not what the schema says this field holds.", {`,
    `extensions: { error: "unfit", [REFUSED]: "" },`,
    "});",
    "",
    ...(joins
      ? [
          "/**",
          " * What marks a record as one a gateway asked for, and holds which type it is of:",
          " * the library has to be told, where a field may answer several. A symbol, so that",
          " * it is no field of the record: a record's version is made of what JSON writes of",
          " * it, and JSON writes no symbol.",
          " */",
          `const ENTITY = Symbol("entity");`,
          "",
          "/** A record as the answer to its representation. It is a copy that is marked: the record itself is kept for the request, and other fields answer it. */",
          "const entityOf = (type: string, answer: Answered): unknown =>",
          "answer.status === 200 && isRecord(answer.body)",
          "? { ...answer.body, [ENTITY]: type }",
          ": recordOf(answer);",
          "",
          "const typeOf: GraphQLTypeResolver<unknown, unknown> = (value) => {",
          "const type = isRecord(value) ? (value as Readonly<Record<symbol, unknown>>)[ENTITY] : undefined;",
          "",
          `return typeof type === "string" ? type : undefined;`,
          "};",
          "",
        ]
      : []),
    "/** What a field asks with, for one request: the handlers, as whoever sent it. */",
    "type Asking = Readonly<{",
    "/** One record. Asked once for each record however many fields point at it. */",
    "read: (of: Readable, key: string) => Promise<Answered>;",
    "/** One page. The lists of a request are asked one after another. */",
    "list: (of: Listable, query: string) => Promise<Answered>;",
    ...(anyWrite
      ? [
          "/** One write, by the name of its field. The library asks for one once the one before it is answered. */",
          "write: (name: string, args: Readonly<Record<string, unknown>>) => Promise<unknown>;",
        ]
      : []),
    "}>;",
    "",
    "/**",
    ` * What every field answers. A field of \`Query\`${anyWrite ? " or \`Mutation\`" : ""} asks a handler,`,
    " * and so does a field that answers the record another points at. Any other is",
    " * read off the record it is a field of, by its own name and nothing inherited: a field",
    " * called `constructor` is the record's, or nothing.",
    " */",
    "const resolve: GraphQLFieldResolver<unknown, Asking> = (source, given, asking, info) => {",
    "const args: Readonly<Record<string, unknown>> = given;",
    "",
    `if (info.parentType.name === "Query") {`,
    ...(isSubgraph
      ? [
          "// The schema as it was written, and nothing that was read after it.",
          `if (info.fieldName === "_service") return { sdl: schemaText };`,
        ]
      : []),
    ...(joins
      ? [
          "// One read for each, in the order they were sent. They are asked side by",
          "// side, as the records that the records of a page point at are.",
          `if (info.fieldName === "_entities" && Array.isArray(args.representations)) {`,
          "return args.representations.map((one: unknown) => {",
          "const named = representationOf(one);",
          "",
          "// None is anything else by now: the scalar refused it with the request.",
          "return named?.key === undefined",
          "? null",
          ": asking.read(named.of, named.key).then((answer) => entityOf(named.type, answer));",
          "});",
          "}",
        ]
      : []),
    ...(isSubgraph ? [""] : []),
    "const root = ROOTS.get(info.fieldName);",
    "",
    "if (root === undefined) return undefined;",
    `if (root.operation === "read") return asking.read(root.of, String(args.id)).then(recordOf);`,
    "",
    "const narrowed = narrowedBy(args.filter);",
    "const [empty] = narrowed.empty;",
    "",
    "// A filter that is refused here is refused by its handler first (`refusedBy`):",
    "// to a caller it does not know, or one who may not list, it says what it",
    "// says of any list, and that is the answer. To any other, what was wrong",
    "// with the filter is said in the words for it.",
    "return empty === undefined",
    "? asking",
    ".list(root.of, queryOf(args, narrowed.pairs))",
    ".then((answer) => (answer.status === 200 ? answer.body : problemOf(answer)))",
    ": asking",
    ".list(root.of, refusedBy(empty))",
    ".then((answer) =>",
    "answer.status === 401 || answer.status === 403",
    "? problemOf(answer)",
    `: problemOf({ status: 422, body: { error: "invalid", issues: narrowed.issues } }),`,
    ");",
    "}",
    "",
    ...(anyWrite
      ? [`if (info.parentType.name === "Mutation") return asking.write(info.fieldName, args);`]
      : []),
    ...(version === undefined
      ? []
      : [
          "if (info.fieldName === VERSION && VERSIONED.has(info.parentType.name)) {",
          "return versionOf(source);",
          "}",
        ]),
    ...(anyWrite ? [""] : []),
    "const follow = FOLLOWS.get(info.parentType.name)?.get(info.fieldName);",
    "const name = follow?.by ?? info.fieldName;",
    "const held = isRecord(source) && Object.hasOwn(source, name) ? source[name] : undefined;",
    "",
    "if (follow === undefined) return fitted(info.returnType, held);",
    "",
    "// A field that points at nothing has no record to ask for.",
    `return typeof held === "string" || typeof held === "number"`,
    "? asking.read(follow.of, String(held)).then(recordOf)",
    ": null;",
    "};",
    "",
    "// ---- What a query hands its fields, read before any is asked ---------------------",
    "",
    "/** What a look over an operation is told: its fragments by name, and the variables as the schema read them. */",
    "type Handing = Readonly<{",
    "fragments: ReadonlyMap<string, FragmentDefinitionNode>;",
    "variables: Readonly<Record<string, unknown>>;",
    "}>;",
    "",
    "/** What a look over an operation has found: the fragments it has been through, or where something does not fit. */",
    "type Looked =",
    `| Readonly<{ kind: "fits"; through: readonly string[] }>`,
    `| Readonly<{ kind: "unfit"; locations: GraphError["locations"] }>;`,
    "",
    "/** Whether a selection is run at all, as the executor reads `@skip` and `@include`. */",
    'const included = (selection: SelectionNode, variables: Handing["variables"]): boolean =>',
    "getDirectiveValues(GraphQLSkipDirective, selection, variables)?.if !== true &&",
    "getDirectiveValues(GraphQLIncludeDirective, selection, variables)?.if !== false;",
    "",
    "/**",
    " * Whether everything an operation hands a field or a directive can be read",
    " * as what that takes, with the variables as they were sent.",
    " *",
    " * The rules a document is held to cannot say. A variable that may be null,",
    " * with a default, may stand where null may not, since left out it is its",
    " * default. Sent as null it is null, and the executor finds that out when it",
    " * comes to the field: after other fields have been asked and put on record,",
    " * and as an error like any failure of its own. So every argument of every",
    " * field and directive the operation would run is read here first, by the",
    " * functions the executor reads them with, and a request that one of them",
    " * cannot read is refused whole, before anything is asked for it.",
    " *",
    " * It goes where the executor would: through the operation and the fragments",
    " * it spreads, and not into what `@skip` and `@include` leave out, nor into a",
    " * fragment only another operation of the document spreads. A fragment is read",
    " * once, since what it hands on is the same wherever it is spread.",
    " */",
    "const handedOn = (",
    "set: SelectionSetNode,",
    "parent: GraphQLNamedType | undefined,",
    "handing: Handing,",
    "so: Looked,",
    "): Looked =>",
    "set.selections.reduce<Looked>((found, selection) => {",
    `if (found.kind === "unfit") return found;`,
    "",
    "const kept = tried(() => included(selection, handing.variables));",
    "",
    `if (kept.kind === "unread") return { kind: "unfit", locations: kept.locations };`,
    "if (!kept.value) return found;",
    "",
    "// No `default` arm: a new kind of selection has to say what it hands on.",
    "switch (selection.kind) {",
    "case Kind.FIELD: {",
    "const fields = isObjectType(parent) ? parent.getFields() : {};",
    "const name = selection.name.value;",
    "// A field the type does not have is `__typename`, which takes nothing.",
    "const field = Object.hasOwn(fields, name) ? fields[name] : undefined;",
    "",
    "if (field === undefined) return found;",
    "",
    "const taken = tried(() => getArgumentValues(field, selection, handing.variables));",
    "",
    `return taken.kind === "unread"`,
    `? { kind: "unfit", locations: taken.locations }`,
    ": selection.selectionSet === undefined",
    "? found",
    ": handedOn(selection.selectionSet, getNamedType(field.type), handing, found);",
    "}",
    "case Kind.INLINE_FRAGMENT:",
    "return handedOn(",
    "selection.selectionSet,",
    "selection.typeCondition === undefined",
    "? parent",
    ": schema.getType(selection.typeCondition.name.value),",
    "handing,",
    "found,",
    ");",
    "case Kind.FRAGMENT_SPREAD: {",
    "const name = selection.name.value;",
    "const fragment = handing.fragments.get(name);",
    "",
    "return fragment === undefined || found.through.includes(name)",
    "? found",
    ": handedOn(",
    "fragment.selectionSet,",
    "schema.getType(fragment.typeCondition.name.value),",
    "handing,",
    `{ kind: "fits", through: [...found.through, name] },`,
    ");",
    "}",
    "}",
    "}, so);",
    "",
    "/** An error of a query that was run, as the answer carries it. */",
    "const errorOf = (error: GraphQLError): GraphError => ({",
    "message: error.message,",
    "...(error.locations === undefined ? {} : { locations: error.locations }),",
    "...(error.path === undefined ? {} : { path: error.path }),",
    "// The names that are text: the mark of a refusal is not one, and stays here.",
    "extensions: Object.fromEntries(Object.entries(error.extensions)),",
    "});",
    "",
    ...(anyWrite
      ? [
          "/** What a write hands its handler, as its route would: the key it names, what reads its body, and its `If-Match`. */",
          "type Handed = Readonly<{",
          "key: string;",
          "sent: () => Promise<unknown>;",
          "ifMatch: string | undefined;",
          "}>;",
          "",
        ]
      : []),
    "/**",
    " * What answers a request, over the app's storage:",
    " *",
    ` *     const graph = ${GRAPH_FACTORY}(repositories${keeps ? ", audit" : ""});`,
    " *",
    " * The handlers are each resource's own, made here from the same repositories",
    " * the routes' are." +
      (keptReads
        ? ` With \`audit\`, every handler a ${anyWrite ? "request" : "query"} asks puts its own entry`
        : keeps
          ? " With `audit`, every handler that writes puts its own entry"
          : " Nothing a query reads goes on record: this project keeps"),
    ...(keeps
      ? [
          " * on record, as it does for a route, all under the one request. A request",
          " * that is refused before any is asked is put on record here, as what it asked",
          ` * of ${rootsSaid(keptReads, anyWrite)} and the status it was answered with.`,
          ...(keptReads ? [] : [" * What is only read goes on record nowhere in this project."]),
        ]
      : [" * its writes, and a query writes nothing."]),
    " *",
    " * In order: the body, as the routes read one; the request's shape; the",
    " * document's length, and then its syntax; which operation; what it would cost;",
    ...(identifies
      ? [" * who is asking, where anything it reaches asks; whether it fits the schema;"]
      : [" * whether it fits the schema;"]),
    " * whether its variables fit what they are declared as, and where they are",
    " * used; and then the fields. Nothing is read from storage before the last,",
    " * and nothing a request can say is left for the last to find wrong.",
    " */",
    `export const ${GRAPH_FACTORY} = (repositories: Repositories${keeps ? `, audit?: ${AUDIT_TYPE}` : ""}) => {`,
    "const handlers = {",
    ...served.map(
      (one) =>
        `${key(one.name)}: ${serverNames(one.resource).handlersFactory}(${dot("repositories", one.name)}${keeps && putsOnRecord(one.resource, input.audited) ? ", audit" : ""}),`,
    ),
    "};",
    ...(anyRead
      ? [
          "// One record of each resource that has a `read`, asked of the handler its",
          "// route asks, with what the route hands it.",
          `const reads: Readonly<Record<Readable, (${takes("key: string")}) => Promise<Answered>>> = {`,
          ...readable.map(
            (one) =>
              `${key(one.name)}: (${names("key", one.guarded)}) => ${dot("handlers", one.name)}.read(${[...(one.guarded ? ["caller"] : []), "key", ...(keptReads ? ["arrived"] : [])].join(", ")}),`,
          ),
          "};",
        ]
      : []),
    ...(anyList
      ? [
          "// A page of each resource that has a `list`. The query is handed over as the",
          "// address a route would have been asked at, and `Accept` as not sent: JSON.",
          `const lists: Readonly<Record<Listable, (${takes("query: string")}) => Promise<Answered>>> = {`,
          ...listable.map(
            (one) =>
              `${key(one.name)}: (${names("query", one.guarded)}) => ${dot("handlers", one.name)}.list(${[...(one.guarded ? ["caller"] : []), "`/?${query}`", "undefined", ...(keptReads ? ["arrived"] : [])].join(", ")}),`,
          ),
          "};",
        ]
      : []),
    ...(anyWrite
      ? [
          "// Each write, by its field of `Mutation`, asked of the handler its route",
          "// asks with what the route hands it: the input as what a body holds, for",
          "// the handler to judge, and `ifMatch` as the header it is.",
          `const writes: ReadonlyMap<string, (${["handed: Handed", ...(identifies ? [`caller: ${CALLER_TYPE}`] : []), `arrived: ${ARRIVED_TYPE}`].join(", ")}) => Promise<Answered>> = new Map<string, (${["handed: Handed", ...(identifies ? [`caller: ${CALLER_TYPE}`] : []), `arrived: ${ARRIVED_TYPE}`].join(", ")}) => Promise<Answered>>([`,
          ...writable.flatMap((one) => one.writes.map((root) => writing(one, root))),
          "]);",
        ]
      : []),
    "",
    "return async (request: GraphRequest): Promise<GraphAnswer> => {",
    "const { body } = request;",
    "",
    "// As a handler asks of a body, and in its order: whether it was read at all,",
    "// then the time, then the size, then whether it is JSON.",
    "if (body === UNSUPPORTED) return NOT_SAID_JSON;",
    "if (body === TIMED_OUT) return OUT_OF_TIME;",
    "if (body === TOO_LARGE) return OVER_LIMIT;",
    "if (body === MALFORMED) return NOT_JSON;",
    "",
    "const sent = sentOf(body);",
    "",
    `if (sent.kind === "refused") return invalid(sent.issues);`,
    "",
    "const parsed = documentOf(sent.query);",
    "",
    `if (parsed.kind === "refused") return parsed.answer;`,
    "",
    "const { document } = parsed;",
    "const chosen = operationOf(document, sent.operationName);",
    "",
    `if (chosen.kind === "refused") return invalid([chosen.issue]);`,
    "",
    "const { operation } = chosen;",
    "const fragments = new Map(",
    "document.definitions.flatMap((definition) =>",
    "definition.kind === Kind.FRAGMENT_DEFINITION",
    "? [[definition.name.value, definition] as const]",
    ": [],",
    "),",
    ");",
    "const defaults = new Map(",
    "(operation.variableDefinitions ?? []).flatMap((variable) =>",
    "variable.defaultValue === undefined",
    "? []",
    ": [[variable.variable.name.value, variable.defaultValue] as const],",
    "),",
    ");",
    ...(joins
      ? [
          "// A default, read once as the one representation it may stand for. No variable",
          "// is in one: the language does not let a default name any.",
          "const defaulted = new Map([...defaults].map(([name, node]) => [name, inDocument(node)] as const));",
          "// The variables a gateway sent its representations in, each read once however",
          "// many fields are handed it, and each default the same. What was sent comes",
          "// last, and so stands where both are.",
          "const sentLists = new Map([",
          "...[...defaults].map(",
          "([name, node]) =>",
          "[",
          "name,",
          "listedIn(node.kind === Kind.LIST ? node.values.map(inDocument) : inDocument(node)),",
          "] as const,",
          "),",
          "...Object.entries(sent.variables).map(([name, value]) => [name, listedIn(value)] as const),",
          "]);",
          "const represented = (field: FieldNode): Represented =>",
          "representedBy(field, sent.variables, sentLists, defaulted);",
        ]
      : []),
    "const sum = selected(",
    "operation.selectionSet,",
    ...(anyWrite
      ? [
          "{",
          `within: { kind: operation.operation === OperationTypeNode.MUTATION ? "mutation" : "query" },`,
          "level: 1,",
          "each: 1,",
          "inline: 0,",
          "open: [],",
          ...(isSubgraph ? ["names: unnamed(),"] : []),
          "},",
        ]
      : [
          `{ within: { kind: "query" }, level: 1, each: 1, inline: 0, open: []${isSubgraph ? ", names: unnamed()" : ""} },`,
        ]),
    joins
      ? "{ fragments, many: (field) => manyOf(field, sent.variables, defaults), represented },"
      : "{ fragments, many: (field) => manyOf(field, sent.variables, defaults) },",
    "NOTHING,",
    ");",
    ...(keeps
      ? [
          `const asked = askedOf(operation, fragments, sent.variables${keptReads && joins ? ", represented" : ""});`,
        ]
      : []),
    ...(keeps
      ? [
          "// What a request that is not run is on record as: each thing it asked of",
          `// ${rootsSaid(keptReads, anyWrite)}, with the status it is answered with. One after another, so the`,
          "// entries are in one order however `audit` keeps them.",
          `const record = (status: number${identifies ? `, caller?: ${CALLER_TYPE}` : ""}): Promise<void> =>`,
          "asked.reduce<Promise<void>>(async (before, one) => {",
          "await before;",
          `await audit?.(entryOf(one, ${identifies ? "caller, " : ""}status, request.arrived));`,
          "}, Promise.resolve());",
        ]
      : []),
    ...(identifies
      ? [
          "// Who is asking, found out once and before anything else is done for them,",
          "// where the query reaches a resource that asks. A query that reaches none",
          "// is answered without, as a route of such a resource is. Where it could",
          "// not be found out the request fails, as a route's does" +
            (keeps ? ", and is on record" : "."),
          ...(keeps ? ["// first: as the 500 it is answered with, by nobody named."] : []),
          `const caller: ${CALLER_TYPE} =`,
          // Asked of what the request named as well, where it is put on record:
          // the walk stops at a limit, and a request refused there is on record
          // by whom all the same.
          keeps ? "sum.asks || asked.some((one) => one.guarded)" : "sum.asks",
          ...(keeps
            ? [
                "? await request.who().catch(async (failure: unknown) => {",
                "await record(500);",
                "",
                "throw failure;",
                "})",
              ]
            : ["? await request.who()"]),
          "// Nobody, for a query the walk found nothing in that asks: should it have",
          "// missed something, that is refused and not answered.",
          `: { kind: "anonymous" };`,
        ]
      : []),
    "// A request that is refused whole" + (keeps ? ": on record first, and then answered." : "."),
    `const refuse = async (issues: readonly GraphIssue[], locations?: GraphError["locations"]): Promise<GraphAnswer> => {`,
    ...(keeps ? [`await record(422${identifies ? ", caller" : ""});`, ""] : []),
    "return invalid(issues, locations);",
    "};",
    "const over = overOf(sum);",
    "",
    "if (over !== undefined) return refuse([over]);",
    "",
    "// Held to the schema, and stopped at the first thing wrong. Only where is",
    "// passed on. What the rule says of it names the schema's own types and",
    "// fields, and suggests the ones it takes the query to have meant: a schema",
    "// that does not describe itself would be read out a guess at a time.",
    "//",
    "// Through `tried`, as everything of a request the library reads is. The",
    "// check goes one call deeper for each level of a value it follows, and a",
    "// value may be nested deeper than there is stack for: two fields of one",
    "// name, one of them handed 800 lists inside one another, are 1,700",
    "// characters the check throws on. A document it cannot get to the end of is",
    "// one that does not fit, and is refused and put on record as one. Thrown",
    "// from here it was a failure of this service, at the will of anybody.",
    "const checked = tried(() => validate(schema, document, RULES, { maxErrors: 1 }));",
    `const unfit = checked.kind === "unread" ? checked : checked.value[0];`,
    "",
    "if (unfit !== undefined) {",
    `return refuse([{ path: "query", message: "Does not fit the schema" }], unfit.locations);`,
    "}",
    "",
    "// The library says what is wrong with a variable as a value, and catches",
    "// what it throws on the way. Through `tried` all the same: nothing a request",
    "// holds is read here on the strength of what the library catches.",
    "const variables = tried(() => {",
    "const rounded = (operation.variableDefinitions ?? []).find((one) =>",
    "roundedIn(typeFromAST(schema, one.type), sent.variables[one.variable.name.value]),",
    ");",
    "",
    "// Thrown as the library throws one, so that it is refused from the one place.",
    `if (rounded !== undefined) throw new GraphQLError("Rounded", { nodes: rounded });`,
    "",
    "return getVariableValues(schema, operation.variableDefinitions ?? [], sent.variables, {",
    "maxErrors: 1,",
    "});",
    "});",
    `const coerced = variables.kind === "read" ? variables.value.coerced : undefined;`,
    "",
    "if (coerced === undefined) {",
    "return refuse(",
    `[{ path: "variables", message: "Do not fit what the query declares them as" }],`,
    `variables.kind === "read" ? variables.value.errors?.[0]?.locations : variables.locations,`,
    ");",
    "}",
    "",
    "const handed = handedOn(",
    "operation.selectionSet,",
    anyWrite
      ? "schema.getRootType(operation.operation) ?? undefined,"
      : "schema.getQueryType() ?? undefined,",
    "{ fragments, variables: coerced },",
    `{ kind: "fits", through: [] },`,
    ");",
    "",
    `if (handed.kind === "unfit") {`,
    "return refuse(",
    `[{ path: "variables", message: "Do not fit where the query uses them" }],`,
    "handed.locations,",
    ");",
    "}",
    "",
    ...(anyRead
      ? [
          "// One call for a record however many fields of the query point at it, and so",
          "// one entry on record. Kept for this request and no longer: the next one is",
          "// somebody else's, and is asked again.",
          ...(anyWrite
            ? [
                "// Nor is any of it kept past a write: what was read before one may be what the",
                "// write changed, or be out of the caller's reach since.",
              ]
            : []),
          ...(joins
            ? ["// A record a gateway names is one of them: named twice, it is read once."]
            : []),
          "const held = new Map<string, Promise<Answered>>();",
        ]
      : []),
    ...(anyList
      ? [
          "// The lists of this request, one after another: each waits for the one asked",
          "// before it, so a query asks storage for one page and its count at a time, as",
          "// a request to a route does. Asked together, the lists of one query took",
          "// every connection a pool had. Which was asked last changes as they are.",
          "const turn = { last: Promise.resolve() };",
        ]
      : []),
    ...(anyWrite
      ? [
          "// What failed first, once something has. The answer is then a 500, and a",
          "// request told that it failed makes no write after the one it failed at.",
          "const failed: { with?: Readonly<{ failure: unknown }> } = {};",
          "// What the writes of this request may still be handed, all together: what one",
          "// body may be. A document names one variable in as many writes as it likes, so",
          "// each given a body's worth would be ten times what a request to a route may",
          "// ask to have read, checked and stored. One there is no room left for is",
          "// refused as a body that is too large is, and leaves the room as it was.",
          "const room = { left: MAX_BODY_BYTES };",
        ]
      : []),
    "const asking: Asking = {",
    ...(anyRead
      ? [
          "read: (of, asked) => {",
          "const key = keyed(asked);",
          "const name = JSON.stringify([of, key]);",
          `const answer = held.get(name) ?? reads[of](${["key", ...passed.map((one) => (one === "arrived" ? "request.arrived" : one))].join(", ")});`,
          "",
          "held.set(name, answer);",
          ...(anyWrite
            ? ["answer.catch((failure: unknown) => {", "failed.with ??= { failure };", "});"]
            : []),
          "",
          "return answer;",
          "},",
        ]
      : [
          "// No resource of this project has a `read`, so no field of `Query` asks for one",
          "// record and no field points at one: `Readable` has no name to be asked by.",
          `read: () => Promise.resolve(${NOTHING_ASKED}),`,
        ]),
    ...(anyList
      ? [
          "list: (of, query) => {",
          `const answer = turn.last.then(() => lists[of](${["query", ...passed.map((one) => (one === "arrived" ? "request.arrived" : one))].join(", ")}));`,
          "",
          "// Whether it failed is its own field's to say: the next is asked either way.",
          "turn.last = answer.then(",
          "() => undefined,",
          "() => undefined,",
          ");",
          "",
          "return answer;",
          "},",
        ]
      : [
          "// No resource of this project has a `list`, so no field of `Query` asks for a",
          "// page: `Listable` has no name to be asked by.",
          `list: () => Promise.resolve(${NOTHING_ASKED}),`,
        ]),
    ...(anyWrite
      ? [
          "write: async (name, args) => {",
          "const write = WRITES.get(name);",
          "const ask = writes.get(name);",
          "",
          "if (write === undefined || ask === undefined) return undefined;",
          "",
          "const key = keyed(String(args.id));",
          "",
          "// A write after a failure is not made. It was asked for all the same, and is",
          "// on record as answered with the 500 the request is.",
          "if (failed.with !== undefined) {",
          `await audit?.(entryOf({ slug: SERVED[write.of].slug, operation: write.operation, ...(write.operation === "create" ? {} : { key }), guarded: SERVED[write.of].guarded }, ${identifies ? "caller, " : ""}500, request.arrived));`,
          "",
          "throw failed.with.failure;",
          "}",
          "",
          "try {",
          "return writtenOf(",
          "await ask(",
          "{",
          "key,",
          "// Held to what a body may be before any of it is handed on, and refused by",
          "// the handler in a route's words where it is more. Measured when the handler",
          "// asks for it, which is once and not before it knows the caller may write: a",
          "// write that is refused for who asked takes no room from the ones after it.",
          "sent: async () => {",
          "const left = leftOf(args.input, room.left);",
          "",
          "if (left < 0) return OVER[write.of];",
          "room.left = left;",
          "",
          "return plain(args.input);",
          "},",
          "ifMatch: matched(args.ifMatch),",
          "},",
          ...(identifies ? ["caller,"] : []),
          "request.arrived,",
          "),",
          ");",
          "} catch (failure) {",
          "failed.with ??= { failure };",
          "",
          "throw failure;",
          ...(anyRead
            ? [
                "} finally {",
                "// Written, or not known to be: whatever is asked for from here on is read.",
                "held.clear();",
              ]
            : []),
          "}",
          "},",
        ]
      : []),
    "};",
    "const result = await execute({",
    "schema,",
    "document,",
    "rootValue: {},",
    "contextValue: asking,",
    "variableValues: sent.variables,",
    "operationName: operation.name?.value,",
    "fieldResolver: resolve,",
    ...(joins ? ["typeResolver: typeOf,"] : []),
    "});",
    "const errors = result.errors ?? [];",
    "// An error nothing here made: a failure, of storage or of this",
    "// service. Nothing of it is for a caller, so it goes on its way as it",
    "// would from a route, to be answered as a failure and written where the",
    "// service's own errors are. What the fields that did answer said is not sent.",
    "const failure = errors.find((error) => !(REFUSED in error.extensions));",
    "",
    "if (failure !== undefined) throw failure.originalError ?? failure;",
    "",
    "const challenge = errors",
    ".map((error) => (error.extensions as Readonly<Record<symbol, unknown>>)[REFUSED])",
    `.find((value): value is string => typeof value === "string" && value !== "");`,
    "",
    "return {",
    "status: 200,",
    "body: {",
    "data: result.data,",
    "...(errors.length === 0 ? {} : { errors: errors.map(errorOf) }),",
    "},",
    "...(challenge === undefined ? {} : { challenge }),",
    "};",
    "};",
    "};",
    "",
  ].join("\n");
};
