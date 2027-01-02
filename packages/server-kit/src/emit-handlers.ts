import type { FieldNode, FieldShape } from "@formationjs/core";
import { jsonText, tsString, ZOD_DATE, ZOD_DATE_TIME, article } from "@formationjs/core";
import type {
  Audited,
  ContainsField,
  FilterField,
  KeyType,
  NewRecordPlace,
  Operation,
  RangeField,
  RangeKind,
  Resource,
  SortKind,
} from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  CALLER_SUBJECT_MAX,
  CONTAINS,
  CONTAINS_MAX,
  CURSOR_MESSAGES,
  CURSOR_TEXT_MAX,
  DEFAULT_AUDITED,
  FILTER_MESSAGES,
  LIST_PARAMETERS,
  RANGE_FROM,
  RANGE_TO,
  SORT_DESCENDING,
  SORT_MESSAGES,
  SORT_PARAMETER,
  newRecordPlace,
  containsFields,
  cursorOrders,
  fieldName,
  filterFields,
  holdsNull,
  inputFields,
  isRead,
  movesFrom,
  narrowsList,
  ownOrderFields,
  placeHeldFields,
  rangeFields,
  requiredInRecord,
  sortFields,
  supports,
} from "@formationjs/resource";
import { OPTION_MESSAGE } from "@formationjs/schema-zod";

import type { Guard } from "./adapters.js";
import { arrivedType } from "./emit-arrival.js";
import { auditEntryType } from "./emit-audit-entry.js";
import {
  asksForEvents,
  followAnswerType,
  followHelpers,
  followHandlerNote,
  followSignature,
  followingType,
  follows,
  followProblems,
  tells,
  tellsOf,
} from "./emit-follow.js";
import {
  CSV_LIMIT,
  CSV_MESSAGES,
  csvKind,
  csvReadHelpers,
  csvRequestHelpers,
  rowIssueType,
  takesCsv,
} from "./emit-import.js";
import { dangles, pinned, pointingFields, refusesImport, unshared } from "./emit-repository.js";
import { takenMessage } from "./emit-unique.js";
import type { ServerNames } from "./names.js";
import type { Kept } from "./records.js";
import {
  asksWho,
  forbidsByRecord,
  namesCaller,
  ownHolds,
  replaces,
  inComment,
  ruleInWords,
} from "./records.js";
import {
  ARRIVED_TYPE,
  AUDIT_ENTRY_TYPE,
  AUDIT_TYPE,
  CALLER_TYPE,
  FOLLOWING_TYPE,
  IDENTIFY_TYPE,
  MODEL_MODULE,
  REPOSITORY_MODULE,
  access,
  keyText,
  nounOf,
} from "./names.js";

/**
 * The handlers module: what each operation *means* over HTTP, with no web
 * framework in it.
 *
 * Which status answers a missing record, what a rejected body looks like, how
 * a key is read out of a URL, what a list does with a nonsense limit: none of
 * that depends on whether Hono or Express is listening. So it is written once,
 * here, as functions from plain values to a plain answer, and an API adapter
 * is left with one job: hand a request's parts to a handler and turn the
 * answer into its framework's response.
 *
 * This is the same extraction `state-kit` and `ui-kit` are for forms, made for
 * the same reason and at the same moment: when a second adapter was about to
 * repeat the first. It is also what keeps the claim honest that every API
 * adapter serves the same API. They cannot differ in a status code, because
 * none of them chooses one.
 *
 * It has a second use that falls out for free. A module with no framework in
 * it runs anywhere a request can be taken apart: a serverless function, a
 * framework's own route file, a test.
 *
 * Two decisions are worth knowing about before reading the output.
 *
 * A validation failure answers with the dotted path of each failing value
 * (`lines.0.sku`), and that spelling is the one the generated forms bind their
 * fields by. So a 422 can be handed to a generated form's server-error channel
 * as it is.
 *
 * And a body is checked twice before a repository sees it: by the schema's
 * validator, then for what the validator accepts and storage cannot hold.
 * That second check is here, and not in each repository, for the reason the
 * statuses are: a value one repository stored and another refused would make
 * the routes answer by which one they were handed. It is also what keeps a
 * write from half-happening. Everything it refuses used to be found out after
 * the record was stored (a location that could not be built, a response that
 * could not be written) or by the database, as a 500.
 *
 * A third decision applies only where a project says who may do what. Then
 * every handler takes the caller as its first argument and asks, before it
 * looks at anything else, whether that caller may. It is asked here for the
 * reason every status is decided here: a rule each binding enforced would be
 * a rule one of them could get wrong, and "who may delete a record" is the
 * last thing that should depend on which web framework is listening. It is
 * asked first so that a caller who may not is told nothing else: not whether
 * the record exists, not what was wrong with the body.
 */

/**
 * How many records a list returns when it is not told, and the most it will.
 * Declared here once: the handlers enforce them and the API's description
 * states them, and the two are emitted from these.
 */
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

// How many records a list answered as CSV holds, and a file taken in may:
// declared beside the reading of a file, which the handlers stand on.
export { CSV_LIMIT } from "./emit-import.js";

/** The media type a list is asked for as CSV by, and answered in. */
export const CSV_MEDIA_TYPE = "text/csv";

/** The one media type a body is read as JSON under: see `jsonRequestHelpers`. */
export const JSON_MEDIA_TYPE = "application/json";

/** What a body that was not read for what it was called is refused by, in every output. */
export const UNSUPPORTED_ERROR = "unsupported_media_type";

/**
 * The sentence such a body is refused with (415), in every output: what was
 * wrong and what to send. `both` is whether the route's resource also takes
 * a file of records, which is then named too.
 *
 * It is the one refusal of a body that carries a sentence. The others are
 * about what a body holds, and whoever wrote the body can read the word. This
 * one is met by somebody with a body that is right, sent by hand: `curl -d`
 * calls it a form unless it is told otherwise.
 */
export const unsupportedMessage = (both: boolean): string =>
  `The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: ${JSON_MEDIA_TYPE}${
    both ? `, or a file of records, with Content-Type: ${CSV_MEDIA_TYPE}` : ""
  }.`;

/**
 * The columns of a list answered as CSV: a record's top-level fields, in the
 * order its JSON has them. A key formation adds comes first, as it does in a
 * record. Each is looked up by name in a record, so a record that leaves a
 * field out still has its cell, empty.
 */
export const csvColumns = (resource: Resource): readonly string[] => [
  ...(resource.key.origin === "added" ? [resource.key.name] : []),
  ...resource.fields.map(fieldName),
];

/**
 * The columns of a list answered as CSV whose text is written as its JSON, in
 * quotes: the fields that may hold text or something else (one of several
 * types, none that is known, a file). A file taken in reads such a column as
 * JSON, there being nothing else to tell `5` from `"5"` by, so text
 * written bare there would come back as a number where it spelled one and be
 * refused where it spelled nothing. A group or a list is read as JSON as well
 * and is never text, so neither is among these.
 */
export const csvSpelled = (resource: Resource): readonly string[] =>
  resource.fields
    .filter(
      (field) =>
        csvKind(field) === "json" && field.shape.kind !== "array" && field.shape.kind !== "object",
    )
    .map(fieldName);

/** What a list answered as CSV is saved as: the resource's plural, as its address has it. */
export const csvFilename = (resource: Resource): string => `${resource.slug}.csv`;

/**
 * The most bytes a request body may be: 100 kB.
 *
 * The handlers do not read a body themselves, so they cannot count it. A
 * binding can, and each used to do as its framework did: Express stopped at
 * this number and answered with a page of its own, and Hono had no limit at
 * all, so any anonymous request could have thirty megabytes buffered and
 * parsed. The number is therefore the handlers' to declare, beside the answer
 * a body over it gets, and every binding reads a body up to it and no further.
 *
 * It is 100 × 1024 and not 100 000 because that is where Express's parser
 * already drew the line by default. An API that was serving a 101 000 byte
 * body yesterday still does.
 */
export const MAX_BODY_BYTES = 102_400;

/**
 * How deep a body may nest, the record itself being the first level.
 *
 * Chosen from the weakest thing downstream, not the strongest. Writing a
 * response with `JSON.stringify` recurses once per level and overflows near
 * 1500; a database parsing a jsonb document gives out sooner (the embedded
 * Postgres the service template starts without a `DATABASE_URL` died between
 * 800 and 1000, and stayed dead). A cap near either number would be a cap one
 * request could still cross on a smaller stack. 64 is more than a real record
 * nests and nowhere near any of them.
 */
const MAX_DEPTH = 64;

/** Whether any operation reads a request body, and so can reject one. */
export const readsBody = (resource: Resource): boolean =>
  supports(resource, "create") || supports(resource, "update");

/**
 * Whether any operation can answer 422 with issues: one that reads a body, and
 * a list, which refuses a query parameter it does not have.
 */
export const refusesRequests = (resource: Resource): boolean =>
  readsBody(resource) || supports(resource, "list");

/**
 * Whether any operation can answer 409: a create, whose key may be taken, and
 * a revise or a remove, which may find its record written to every time it
 * was about to write.
 */
export const conflicts = (resource: Resource): boolean =>
  supports(resource, "create") || supports(resource, "update") || supports(resource, "delete");

/**
 * Whether any operation can be told which version of a record it may write
 * over (`If-Match`), and so can answer 412: a replace, a revise and a remove.
 */
export const conditional = (resource: Resource): boolean =>
  supports(resource, "update") || supports(resource, "delete");

/**
 * Whether anything here makes a record's version: to answer with, or to hold a
 * write to. Only a resource that can be listed and nothing else does not.
 */
export const versions = (resource: Resource): boolean =>
  answersRecord(resource) || conditional(resource);

/** Whether any operation addresses one record, and so reads a key out of the URL. */
const addressesOne = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update") || supports(resource, "delete");

/** Whether any operation answers with a record. */
export const answersRecord = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "create") || supports(resource, "update");

/**
 * The client's own fields that a table holds in a `date` or `timestamptz`
 * column and a record holds as ISO text. Only a record's own fields: a date
 * deeper down is text inside a jsonb document, which holds any text.
 */
const storedDates = (resource: Resource): readonly FieldNode[] =>
  inputFields(resource).filter(
    (field) =>
      field.shape.kind === "date" && (field.shape.encoding === "iso-string" || isCoerced(field)),
  );

/** Whether the validator makes the `Date` it holds of what is sent (`z.coerce.date()`). */
const isCoerced = ({ shape }: FieldNode): boolean =>
  shape.kind === "date" && shape.encoding === "date-object" && shape.coerce === true;

/**
 * Whether a create has to look at the key before storing under it. A key the
 * client mints is the last segment of its record's address, and text or a
 * number can be something no address carries. A uuid cannot: once the
 * validator has passed it, it is thirty-six characters a URL takes as they are.
 */
const checksKey = (resource: Resource): boolean =>
  supports(resource, "create") &&
  resource.key.mintedBy === "client" &&
  resource.key.type !== "uuid";

/**
 * Whether any operation is open to named roles only, and so can answer 403. A
 * resource open to whoever is signed in asks who is calling and never refuses
 * someone it could identify.
 */
export const forbids = (guard: Guard | undefined): boolean =>
  guard !== undefined &&
  // A move of a record's state is asked for roles as an operation is, by the
  // same function and with the same answer.
  [...Object.values(guard.access), ...(guard.moves ?? []).map((move) => move.grant)].some(
    (grant) => grant.kind === "roles",
  );

/**
 * Whether anything the handlers do can answer 403: a role somebody lacks
 * (`forbids`), or a rule about whose a record is (`forbidsByRecord`). The
 * second is the same answer in the same words, given in more places, so the
 * answer type, the problem type and the one constant are declared for either.
 * How `refusal` reads a grant is still `forbids`'s alone to say: a record rule
 * adds no kind of grant.
 */
const answersForbidden = (guard: Guard | undefined, kept: Kept | undefined): boolean =>
  forbids(guard) || (guard !== undefined && forbidsByRecord(kept));

/**
 * An issue's declaration, where any operation can answer with one.
 *
 * On its own, and exported, for the types module (`emit-types.ts`): a client
 * reads issues out of a 422 and is typed by this, and beside routes in another
 * language there is no handlers module for it to take the type from.
 */
export const issueType = (resource: Resource, names: ServerNames): readonly string[] =>
  refusesRequests(resource)
    ? [
        "/**",
        " * One thing wrong with a request: a value in its body, at the dotted path a",
        " * form field is bound by, or a parameter in a list's query, by its name.",
        " */",
        `export type ${names.issueType} = Readonly<{ path: string; message: string }>;`,
        "",
        ...rowIssueType(resource, names),
      ]
    : [];

const problemType = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  kept: Kept | undefined,
): readonly string[] => [
  ...issueType(resource, names),
  "/** What an answer that is not a success carries. */",
  `export type ${names.problemType} =`,
  ...[
    ...(guard === undefined ? [] : [`Readonly<{ error: "unauthenticated" }>`]),
    ...(answersForbidden(guard, kept) ? [`Readonly<{ error: "forbidden" }>`] : []),
    ...(readsBody(resource)
      ? [
          `Readonly<{ error: "malformed" }>`,
          `Readonly<{ error: "timed_out" }>`,
          `Readonly<{ error: "too_large" }>`,
          // The one refusal that carries a sentence: it is what somebody who
          // sent a body by hand (`curl -d`, which calls it a form) is told,
          // and the word alone does not say what to send.
          `Readonly<{ error: "${UNSUPPORTED_ERROR}"; message: string }>`,
        ]
      : []),
    ...(refusesRequests(resource)
      ? [`Readonly<{ error: "invalid"; issues: readonly ${names.issueType}[] }>`]
      : []),
    // What a file of records is refused with: the row it stopped being a file
    // on, and the first of its issues, each with its row, with how many in all.
    ...(takesCsv(resource)
      ? [
          `Readonly<{ error: "malformed"; row: number }>`,
          `Readonly<{ error: "invalid"; issues: readonly ${names.rowIssueType}[]; total: number }>`,
        ]
      : []),
    ...(addressesOne(resource) ? [`Readonly<{ error: "not_found" }>`] : []),
    ...(conflicts(resource) ? [`Readonly<{ error: "conflict" }>`] : []),
    // A third thing a 409 can say, of a write that would move a record's
    // state where it may not go: which field, the word held, and the words
    // that may follow it.
    ...(moved(resource) === undefined
      ? []
      : [
          `Readonly<{ error: "${NOT_A_MOVE}"; field: ${tsString(moved(resource)?.field ?? "")}; from: string; moves: readonly (${wordsType(resource)})[] }>`,
        ]),
    ...(pinned(resource) ? [`Readonly<{ error: "referenced"; by: ${names.referrerType} }>`] : []),
    ...(conditional(resource) ? [`Readonly<{ error: "changed" }>`] : []),
    ...(follows(resource) ? followProblems : []),
  ].map((variant) => `  | ${variant}`),
  // No operation is the one case with no failure to report, and no resource
  // has none; the arm keeps the type well-formed if that ever changes.
  ...(refusesRequests(resource) || addressesOne(resource) || guard !== undefined
    ? []
    : ["  never"]),
  ";",
  "",
];

// ---- A record's state, and the moves between its words ----------------------------
//
// What the handlers do about a field whose schema says which of its words may
// follow which (`Resource.moves`). Two rules, each asked in every way a record
// is written. A create stores the word a record starts as: asked of a create's
// body and of every row of a file. And a write changes the word only by a
// move the schema lists: asked of the record as it is held, inside the change
// a repository is handed, so a replace and a revise are both asked and a
// record moved while a write was deciding is asked about again.

/** What the body of a 409 says of a write that is no move the schema lists. */
export const NOT_A_MOVE = "not_a_move";

/** The moves a resource's updates are held to, or nothing where it has none or nothing updates it. */
const moved = (resource: Resource): Resource["moves"] =>
  supports(resource, "update") ? resource.moves : undefined;

/** The moves a resource's creates are held to the start of, or nothing. */
const started = (resource: Resource): Resource["moves"] =>
  supports(resource, "create") ? resource.moves : undefined;

/** The words of a resource's state, as a TypeScript type: each as text. */
const wordsType = (resource: Resource): string =>
  (resource.moves?.words ?? []).map((word) => tsString(word)).join(" | ");

/**
 * The grants a move is asked for besides the one for an update: those the
 * config states that ask anything. One open to anyone asks nothing, and is
 * left out of what is generated as a word with no grant is.
 */
const moveGrants = (resource: Resource, guard: Guard | undefined): NonNullable<Guard["moves"]> =>
  moved(resource) === undefined
    ? []
    : (guard?.moves ?? []).filter((move) => move.grant.kind !== "anyone");

/** What a create is told that names any word but the one a record starts as. */
const startsAs = (start: string): string => `A new record starts as "${start}"`;

/**
 * What the handlers module declares for a record's state: the word one starts
 * as, the moves, and the two questions asked of a write. Each only where an
 * operation asks it.
 */
const moving = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
): readonly string[] => {
  const moves = resource.moves;

  if (moves === undefined || (started(resource) === undefined && moved(resource) === undefined)) {
    return [];
  }

  const noun = nounOf(resource);
  const field = moves.field;
  const words = wordsType(resource);
  // What holds a word of the field: a record, or a body the validator has
  // passed. Written out where it is used and not given a name: a type's name
  // is one a resource could have had (`RESERVED_NAMES`), and each constant
  // here has an underscore in it for the same reason.
  const holding = `Readonly<{ ${keyText(field)}?: ${words} | undefined }>`;
  const grants = moveGrants(resource, guard);
  const leaving = moves.words.filter((word) => movesFrom(moves, word).length > 0);

  return [
    "/**",
    ` * The word ${article(noun)} ${noun} starts as, in \`${inComment(field)}\`: the default its schema states. A create`,
    " * stores this word and no other, and so does every row of a file.",
    " */",
    `const STARTS_AS = ${tsString(moves.start)};`,
    "",
    "/**",
    ` * The word a record holds, or a body the validator has passed. The word ${article(noun)} ${noun}`,
    " * starts as where there is none: a record that lacks the field is one the",
    " * validator fills in at its next write, with that word.",
    " */",
    `const stateOf = (held: ${holding}): ${words} => ${access("held", field)} ?? STARTS_AS;`,
    "",
    ...(started(resource) === undefined
      ? []
      : [
          "/**",
          " * What is wrong with a body that would start a record anywhere else. A record",
          " * gets to any other word by the moves below, from here.",
          " */",
          `const unstarted = (input: ${holding}): readonly ${names.issueType}[] =>`,
          "  stateOf(input) === STARTS_AS",
          "    ? []",
          `    : [{ path: ${tsString(field)}, message: ${tsString(startsAs(moves.start))} }];`,
          "",
        ]),
    ...(moved(resource) === undefined
      ? []
      : [
          "/**",
          ` * The words that may follow each word of \`${inComment(field)}\`, as the schema lists them under`,
          " * `x-formation-moves`. A word that is not here has no move out of it: one the",
          " * schema lists nothing after, and one the schema does not know (written by",
          " * SQL, or from before the schema changed).",
          " *",
          " * A map and not an object. The words are the schema's own, and a word may be",
          " * a name every object has (`constructor`), which a map looks up as text.",
          " */",
          `const MOVES_FROM: ReadonlyMap<string, readonly (${words})[]> = new Map<string, readonly (${words})[]>([`,
          ...leaving.map(
            (word) =>
              `[${tsString(word)}, [${movesFrom(moves, word)
                .map((to) => tsString(to))
                .join(", ")}]],`,
          ),
          "]);",
          "",
          ...(grants.length === 0
            ? []
            : [
                "/**",
                ` * Who may move ${article(noun)} ${noun} to a word, as formation.config.json says under \`moves\`:`,
                " * asked besides `MAY.update`, of a move the schema lists, by the word moved",
                " * to. A word that is not here asks nothing more. It is generated from that",
                " * file, so a grant is changed there and not here.",
                " */",
                `const MOVE_MAY: ReadonlyMap<string, ${moveGrantType(guard)}> = new Map<string, ${moveGrantType(guard)}>([`,
                ...grants.map((move) => `[${tsString(move.to)}, ${grantText(move.grant)}],`),
                "]);",
                "",
              ]),
          "/**",
          " * What a write is refused with that would change the word a record holds, or",
          " * `undefined` when it may go on. Asked of the record as it is held, inside",
          " * the change a repository is handed, so it is asked again of a record that",
          " * was written to in between.",
          " *",
          " * A write that leaves the word as it is is no move. One to a word the schema",
          " * does not list after the word held is a 409 that names the words that are",
          " * listed, whoever asks: the list is in the schema, which is no secret.",
          ...(grants.length === 0
            ? []
            : [
                " * Only a move that is listed is then asked who may make it, and is refused",
                " * as an operation is: 401, or 403.",
              ]),
          " */",
          `const unmoved = (${[`current: ${holding}`, `input: ${holding}`, ...(grants.length === 0 ? [] : [`caller: ${CALLER_TYPE}`])].join(", ")}): ${names.answerType} | undefined => {`,
          "const from = stateOf(current);",
          "const to = stateOf(input);",
          "",
          "if (from === to) return undefined;",
          "",
          "const moves = MOVES_FROM.get(from) ?? [];",
          "",
          ...(grants.length === 0
            ? [
                "return moves.includes(to)",
                "  ? undefined",
                `  : { status: 409, body: { error: "${NOT_A_MOVE}", field: ${tsString(field)}, from, moves } };`,
              ]
            : [
                "if (!moves.includes(to))",
                `  return { status: 409, body: { error: "${NOT_A_MOVE}", field: ${tsString(field)}, from, moves } };`,
                "",
                "const grant = MOVE_MAY.get(to);",
                "",
                "return grant === undefined ? undefined : refusal(caller, grant);",
              ]),
          "};",
          "",
        ]),
  ];
};

/** How the table of who may make a move types a grant: by the kinds of grant there are. */
const moveGrantType = (guard: Guard | undefined): string =>
  forbids(guard) ? `"signed-in" | readonly string[]` : `"signed-in"`;

/**
 * The lines of a `change` that ask whether the write is a move there is, once
 * `parsed.data` is what would be written: after whose the record is and after
 * its version, so a caller who is not given the record, or who wrote for a
 * record that has since changed, learns nothing of its state from a 409.
 */
const movingOn = (resource: Resource, guard: Guard | undefined): readonly string[] =>
  moved(resource) === undefined
    ? []
    : [
        "// Then the move: the word held and the word that would be written.",
        `const stopped = unmoved(current, parsed.data${moveGrants(resource, guard).length === 0 ? "" : ", caller"});`,
        "",
        `if (stopped !== undefined) return { kind: "refuse", refusal: stopped };`,
        "",
      ];

/** The paragraph of the handlers' own comment that says what a record's state is held to. */
const movesInWords = (resource: Resource, guard: Guard | undefined): readonly string[] => {
  const moves = resource.moves;

  return moves === undefined || (started(resource) === undefined && moved(resource) === undefined)
    ? []
    : [
        " *",
        ` * \`${inComment(moves.field)}\` is a record's state, with the moves its schema lists (\`x-formation-moves\`).`,
        ...(started(resource) === undefined
          ? []
          : [
              ` * A create stores ${inComment(tsString(moves.start))}, the word a record starts as, and one that names`,
              " * another is a 422 at that field. So is such a row of a file.",
            ]),
        ...(moved(resource) === undefined
          ? []
          : [
              " * A write that would change the word to one that does not follow it is a 409",
              ` * that names the words that do (\`${NOT_A_MOVE}\`), with nothing written. It is`,
              " * asked of the record as it is held, after whose the record is and after its",
              " * version, and a write that leaves the word as it is is always let through.",
              ...(moveGrants(resource, guard).length === 0
                ? []
                : [
                    " * A move that is listed is then asked who may make it (`MOVE_MAY`), and is",
                    " * refused as an operation is.",
                  ]),
            ]),
      ];
};

/**
 * The statuses that carry a problem and nothing else, for the operations this
 * resource has. A 401 is not among them: it carries a challenge too, and is a
 * variant of its own (see `answerType`).
 */
const problemStatuses = (
  resource: Resource,
  guard: Guard | undefined,
  kept: Kept | undefined,
): readonly number[] => [
  ...(readsBody(resource) ? [400] : []),
  ...(answersForbidden(guard, kept) ? [403] : []),
  ...(addressesOne(resource) ? [404] : []),
  ...(readsBody(resource) ? [408] : []),
  ...(conflicts(resource) ? [409] : []),
  ...(conditional(resource) ? [412] : []),
  ...(readsBody(resource) ? [413, 415] : []),
  ...(refusesRequests(resource) ? [422] : []),
];

/** Whether a 200 can carry a record: from a read or an update. */
const answersOne = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update");

/**
 * The answer type: one variant per kind of status, so a binding can tell a
 * create from the rest by its status and the compiler knows which one carries
 * a location. Only the variants this resource's operations can produce are
 * declared, which is what lets a binding compare a status without the
 * compiler objecting that it never occurs.
 */
const answerType = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  kept: Kept | undefined,
): readonly string[] => [
  "/**",
  " * An HTTP answer, as data. A binding for a web framework turns this into that",
  " * framework's response and decides nothing: not the status, not the body.",
  " */",
  `export type ${names.answerType} =`,
  ...(guard === undefined
    ? []
    : [
        "  /**",
        "   * Not identified. `challenge` is what to come back with, and goes out as the",
        "   * `WWW-Authenticate` header: a 401 without one tells a client that it was",
        "   * refused and not what would have been accepted.",
        "   */",
        `  | Readonly<{ status: 401; body: ${names.problemType}; challenge: string }>`,
      ]),
  // A record and a page are two variants, though both are a 200: a record has
  // a version to send with it, and a binding tells them apart by that.
  ...(answersOne(resource)
    ? [
        "  /**",
        "   * A record. `etag` is its version, and goes out as the `ETag` header: what a",
        "   * client sends back as `If-Match` to write over this record and no other.",
        "   */",
        `  | Readonly<{ status: 200; body: ${names.recordType}; etag: string }>`,
      ]
    : []),
  ...(supports(resource, "list")
    ? [
        `  | Readonly<{ status: 200; body: ${names.pageType} }>`,
        "  /**",
        "   * The list as CSV, for a request whose `Accept` asked for it. `csv` is the",
        "   * file, `filename` what a browser saves it as (the `Content-Disposition`),",
        "   * `rows` how many records it holds, and `total` how many the list has as it",
        "   * was narrowed (the `X-Total-Count`), which the file cannot say of itself.",
        "   */",
        "  | Readonly<{ status: 200; csv: string; filename: string; rows: number; total: number }>",
      ]
    : []),
  ...(supports(resource, "create")
    ? [
        "  /**",
        "   * Created. `location` is the new record's key, as the last segment of its",
        "   * address, and `etag` its version.",
        "   */",
        `  | Readonly<{ status: 201; body: ${names.recordType}; location: string; etag: string }>`,
        "  /**",
        "   * A file of records taken in: every one of them stored, and how many. It has",
        "   * no `location`, which is how a binding tells it from a create's.",
        "   */",
        "  | Readonly<{ status: 201; body: Readonly<{ created: number }> }>",
      ]
    : []),
  ...(problemStatuses(resource, guard, kept).length > 0
    ? [
        `  | Readonly<{ status: ${problemStatuses(resource, guard, kept).join(" | ")}; body: ${names.problemType} }>`,
      ]
    : []),
  ...(supports(resource, "delete")
    ? ["  /** Done, with nothing to say. */", "  | Readonly<{ status: 204 }>"]
    : []),
  ";",
  "",
];

/**
 * Reading the key out of the URL. A value that cannot be a key is treated as a
 * record that does not exist, because that is what it is, and because handing
 * `not-a-uuid` to a database's uuid column is an error rather than an empty
 * result. That holds for every kind of key, text included: a text column
 * cannot hold U+0000, so a key with one in it names no record, and a database
 * asked for it answers with an encoding error where a map answers "no".
 */
const keyHelper = (resource: Resource, names: ServerNames): readonly string[] => {
  // No `default` arm: a new key type has to say how it is read from a URL.
  switch (resource.key.type) {
    case "uuid":
      return [
        // Declared once in a module: a list reads a uuid out of its query
        // before this is reached, and has declared the pattern by then.
        ...(listReads(resource, "uuid") ? [] : UUID_PATTERN),
        "// Lower case, whatever case the URL spelled it in. A uuid is a number, and a",
        "// database compares the number and returns it in lower case, so that is the",
        "// one spelling every repository is asked by.",
        `const keyOf = (raw: string): ${names.keyType} | undefined =>`,
        "  UUID.test(raw) ? raw.toLowerCase() : undefined;",
        "",
      ];
    case "integer":
      return [
        `const keyOf = (raw: string): ${names.keyType} | undefined => {`,
        "const parsed = /^\\d+$/.test(raw) ? Number(raw) : Number.NaN;",
        "",
        "return Number.isSafeInteger(parsed) ? parsed : undefined;",
        "};",
        "",
      ];
    case "string":
      return [
        "// No text column holds U+0000, so no record has a key with one in it, and a",
        "// database asked for such a key answers with an error where it should miss.",
        "// Nor does one hold half of a surrogate pair. No address can be read as one,",
        "// but a key in a body can hold it, and the database's driver sends a whole",
        "// character in its place: the key of another record, to be read or removed.",
        `const keyOf = (raw: string): ${names.keyType} | undefined =>`,
        `  /\\u0000|\\p{Cs}/u.test(raw) ? undefined : raw;`,
        "",
      ];
  }
};

/**
 * The iterative pass over a validated body, for what no storage holds.
 *
 * Emitted as a walk that goes down one level per turn, for a fixed number of
 * turns, and never calls itself. A recursive walk would be shorter and would
 * overflow the stack on exactly the input it exists to refuse.
 */
const storableCheck = (names: ServerNames): readonly string[] => [
  "/**",
  " * How deep a body may nest, the record itself being the first level. More than",
  " * a real record needs and far less than what breaks things: writing a response",
  " * as JSON recurses once per level, and so does a database reading a document.",
  " */",
  `const MAX_DEPTH = ${MAX_DEPTH};`,
  "",
  "/**",
  " * Text no column holds. U+0000 is refused by a text column and by jsonb alike.",
  " * Half a surrogate pair is not text at all: jsonb refuses it, and a text column",
  " * stores some other character in its place.",
  " */",
  "const UNSTORABLE_TEXT = /\\u0000|\\p{Cs}/u;",
  "",
  "type Held = Readonly<{ path: string; value: unknown }>;",
  "",
  "const under = (path: string, key: string | number): string =>",
  '  path === "" ? String(key) : `${path}.${key}`;',
  "",
  "/**",
  " * What a list or an object holds, each value at its dotted path. A property's",
  " * name is held beside its value, at the same path: it is text a document stores",
  " * too, and is checked the way a value's text is.",
  " */",
  "const contents = ({ path, value }: Held): readonly Held[] =>",
  "  Array.isArray(value)",
  "    ? value.map((item: unknown, index) => ({ path: under(path, index), value: item }))",
  `    : typeof value === "object" && value !== null`,
  "      ? Object.entries(value).flatMap(([key, item]: [string, unknown]) => [",
  "          { path: under(path, key), value: key },",
  "          { path: under(path, key), value: item },",
  "        ])",
  "      : [];",
  "",
  "/**",
  " * What is wrong with a body the validator accepted and no storage could hold:",
  " * text with a character no column takes, and a value nested deeper than",
  " * anything downstream can read. Each is answered like any other invalid value,",
  " * at its path, before a repository is asked to store it.",
  " *",
  " * It goes down one level per turn, for a fixed number of turns, and never calls",
  " * itself: a body nested ten thousand deep is refused by counting. A walk that",
  " * recursed would run out of stack on the very input it is here to stop.",
  " */",
  `const unstorable = (input: unknown): readonly ${names.issueType}[] => {`,
  "const walked = Array.from({ length: MAX_DEPTH }).reduce<",
  `  Readonly<{ level: readonly Held[]; issues: readonly ${names.issueType}[] }>`,
  ">(",
  "(state) => {",
  "const held = state.level.flatMap(contents);",
  "",
  "return {",
  `level: held.filter(({ value }) => typeof value === "object" && value !== null),`,
  "issues: [",
  "...state.issues,",
  "...held",
  `.filter(({ value }) => typeof value === "string" && UNSTORABLE_TEXT.test(value))`,
  `.map(({ path }) => ({ path, message: "Holds a character that cannot be stored" })),`,
  "],",
  "};",
  "},",
  `{ level: [{ path: "", value: input }], issues: [] },`,
  ");",
  "",
  "return [",
  "...walked.issues,",
  "// Whatever is still a list or an object after the last turn is one level too deep.",
  "...walked.level.map(({ path }) => ({",
  "path,",
  "message: `Nested more than ${MAX_DEPTH} levels deep`,",
  "})),",
  "];",
  "};",
  "",
];

/** Whether a choice among values is anywhere in a shape, with no sentence of the schema's own for a wrong one. */
const choosesIn = (shape: FieldShape): boolean => {
  // No `default` arm: a new shape has to say whether it holds others.
  switch (shape.kind) {
    case "enum":
      return shape.message === undefined;
    case "array":
      return choosesIn(shape.of);
    case "object":
      return shape.fields.some((field) => choosesIn(field.shape));
    case "union":
      return shape.variants.some(choosesIn);
    case "string":
    case "number":
    case "boolean":
    case "date":
    case "file":
    case "unsupported":
      return false;
  }
};

const offersChoices = (resource: Resource): boolean =>
  inputFields(resource).some((field) => choosesIn(field.shape));

/** What the message of an issue is written as, in the handlers of a resource. */
const messageOf = (resource: Resource): string =>
  offersChoices(resource) ? "optionSaid(issue)" : "issue.message";

/**
 * Names the choices to whoever sent a value that is none of them. Said here and
 * not in the schema, which a form validates with too: under a select that lists
 * them, "Select an option" is the better sentence. In the words of
 * `optionsMessage`, which a service in Rust answers with.
 */
const optionSaid: readonly string[] = [
  "/**",
  " * What is wrong with a value, as whoever sent it needs it. The schema's own",
  " * sentence for a wrong choice is a form's, read under the choices: here they are",
  " * named.",
  " */",
  "const optionSaid = (issue: z.core.$ZodIssue): string =>",
  `  issue.code === "invalid_value" && issue.message === ${tsString(OPTION_MESSAGE)}`,
  '    ? `Must be ${issue.values.length === 1 ? "" : "one of: "}${issue.values.map(String).join(", ")}`',
  "    : issue.message;",
  "",
];

/**
 * Year 0000, in a field a table holds as a date. ISO text can spell it and
 * `z.iso.date()` and `z.iso.datetime()` let it through, but the calendar a
 * database keeps goes from 1 BC to AD 1 with nothing between, so Postgres
 * refuses the value outright. It is the one date the validator accepts and a
 * column does not.
 *
 * Checked here because the schema cannot be made to: an authored validator is
 * not the generator's to amend, and the generated one is the same module a
 * form validates with, where a year of 0000 is nobody's problem.
 */
const datesCheck = (resource: Resource, names: ServerNames): readonly string[] => {
  const dates = storedDates(resource);
  const coerced = dates.some(isCoerced);

  return dates.length === 0
    ? []
    : [
        "/**",
        " * No calendar a database keeps has a year 0000, though ISO text can spell one",
        " * and the validator lets it through. Nor is there a spelling every database",
        " * and driver reads alike for a moment that is kept as the year 10000.",
        ...(coerced
          ? [
              " * A `Date` made of what was sent can be in any year at all, and one outside",
              " * four digits has no spelling every driver and database reads alike.",
            ]
          : []),
        " */",
        `const undatable = (input: ${names.inputType}): readonly ${names.issueType}[] =>`,
        "[",
        ...dates.map(
          (field) =>
            `{ path: ${tsString(fieldName(field))}, value: ${access("input", fieldName(field))} },`,
        ),
        "].flatMap(({ path, value }) =>",
        // Each asked only where a field may be it: of a value that is never text,
        // the compiler takes no question about text.
        ...(dates.every(isCoerced)
          ? []
          : [
              `typeof value === "string" && value.startsWith("0000-")`,
              `? [{ path, message: "Must not be in the year 0000" }]`,
              ":",
              // The last second of the last year, and a fraction that is a whole
              // second once it is kept to a millionth, which is how it is kept.
              // The validator takes it, being in 9999 as written; stored, it is
              // the year 10000, which the same validator then refuses on every
              // revise of the record, and which each repository spelled its own way.
              //
              // Asked as Postgres asks it: the fraction read as a number, and
              // that number kept to a millionth. Its digits cannot be asked
              // instead. `.99999949999999999` has a 4 where a rounding digit
              // would be, and is `.9999995` once it is read as a number, the
              // two being closer than two numbers can be told apart.
              'typeof value === "string" && Number(`0${/^9999-12-31T23:59:59(\\.\\d+)/.exec(value)?.[1] ?? ""}`) * 1e6 >= 999_999.5',
              `? [{ path, message: "Must not round up into the year 10000" }]`,
              ":",
            ]),
        ...(coerced
          ? [
              "value instanceof Date && (value.getUTCFullYear() < 1 || value.getUTCFullYear() > 9999)",
              `? [{ path, message: "Must be in a year from 1 to 9999" }]`,
              ":",
            ]
          : []),
        "[],",
        ");",
        "",
      ];
};

/**
 * A client-minted key no URL can address, refused before a record is stored
 * under it. Stored, such a record is listed and can never be read, replaced
 * or deleted: the create's own `Location` answers 404, or, for `.` and `..`,
 * is resolved by the client into the address of something else.
 */
const keyCheck = (resource: Resource, names: ServerNames): readonly string[] => {
  const path = tsString(resource.key.name);

  if (!checksKey(resource)) return [];

  // No `default` arm: a new key type has to say which of its values no URL carries.
  switch (resource.key.type) {
    case "string":
      return [
        "/**",
        " * A key the client mints is the last segment of its record's address, and",
        " * these three cannot be one. The empty text is the collection's own address.",
        " * `.` and `..` are resolved away by every URL parser, percent-encoded or not,",
        " * so a request for them arrives somewhere else. A record stored under any of",
        " * them could never be read, replaced or deleted.",
        " */",
        `const unaddressable = (key: string): readonly ${names.issueType}[] =>`,
        `  key === "" || key === "." || key === ".."`,
        `    ? [{ path: ${path}, message: "Cannot be the last part of a URL" }]`,
        "    : [];",
        "",
      ];
    case "integer":
      return [
        "/**",
        " * A key the client mints is the last segment of its record's address, which",
        " * is read as digits and nothing else (see `keyOf`). A record stored under a",
        " * negative number could never be read, replaced or deleted.",
        " */",
        `const unaddressable = (key: number): readonly ${names.issueType}[] =>`,
        `  key < 0 ? [{ path: ${path}, message: "Must not be negative" }] : [];`,
        "",
      ];
    case "uuid":
      return [];
  }
};

/**
 * How a uuid is spelled, as the source of a pattern that is matched whatever
 * the case of its letters. Exported for whatever checks one before the routes
 * are asked: a page's control over a list, which says what is no uuid beside
 * itself. The handlers that are not written in TypeScript read one by the
 * same rule in a function of their own (`uuid_of`, in `@formationjs/api-axum`).
 */
export const UUID_SPELLING = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

/** The pattern a uuid is read by, wherever a module reads one: once, by whichever reads first. */
const UUID_PATTERN: readonly string[] = [`const UUID = /${UUID_SPELLING}/i;`, ""];

// Exhaustive on purpose: a new key type has to say what a place holds its key as.
const KEY_PLACED: Readonly<Record<KeyType, SortKind>> = {
  uuid: "uuid",
  integer: "number",
  string: "text",
};

/**
 * Every field a place in this resource's list can hold, the key first, each
 * with the kind of value an order compares it as: what a cursor is read into.
 */
const placed = (resource: Resource): readonly Readonly<{ name: string; kind: SortKind }>[] => [
  { name: resource.key.name, kind: KEY_PLACED[resource.key.type] },
  ...placeHeldFields(resource),
];

/**
 * Whether these handlers write a cursor and read one back: whether the list
 * has an order that is read on from one (`cursorOrders`). Where it has none,
 * nothing that makes or takes apart a cursor is written, and what is left is
 * the few lines that refuse `after`.
 */
const cursored = (resource: Resource): boolean =>
  supports(resource, "list") && cursorOrders(resource).kind !== "none";

/**
 * Whether the reading of a list's query reads a value of this kind out of
 * text: a cursor's, for a field a place holds, or for a uuid a filter's.
 * Asked by what else in the module reads one, so that the pattern both read
 * by is declared once. A list with no cursor reads no place.
 */
const listReads = (resource: Resource, kind: SortKind): boolean =>
  supports(resource, "list") &&
  ((cursored(resource) && placed(resource).some((field) => field.kind === kind)) ||
    (kind === "uuid" && filterFields(resource).some((filter) => filter.kind === "uuid")));

// The parameters a list reads for itself, which are not asked of its filters:
// the three that page, and the one that says what order it is in.
const paging = LIST_PARAMETERS.map((name) => `name !== ${tsString(name)}`).join(" && ");

/**
 * Reading what order a list was asked for.
 *
 * `sort` is read like a filter and not like `limit`: one that makes no sense
 * is refused, where a limit that makes none falls back to its default. A list
 * in an order nobody asked for looks exactly like an answer, as a list that
 * was not narrowed does.
 *
 * The field's name is looked for among the list's own and nowhere else, so
 * `?sort=constructor` is one more name that is not there.
 */
const sortHelpers = (resource: Resource, names: ServerNames): readonly string[] => [
  "/** The fields this list can be put in order of. */",
  `const SORTS: readonly ${names.sortType}["by"][] = [${sortFields(resource)
    .map(({ name }) => tsString(name))
    .join(", ")}];`,
  "",
  "/**",
  " * The order a list's query asks for: none, one of this list's, or what is wrong",
  ` * with the asking. \`${SORT_PARAMETER}\` names one field, with a \`${SORT_DESCENDING}\` before it for the largest first.`,
  " * One that names anything else is refused and not passed over: a list in an",
  " * order nobody asked for looks exactly like an answer.",
  " */",
  "const sortOf = (",
  "  query: URLSearchParams,",
  `): Readonly<{ sort?: ${names.sortType}; issues: readonly ${names.issueType}[] }> => {`,
  `const values = query.getAll(${tsString(SORT_PARAMETER)});`,
  `const value = values[0] ?? "";`,
  "// As it is spelled, and then without the sign. A field's own name may start",
  "// with the sign, and where one does no field has the rest of it for a name,",
  "// so at most one of the two finds a field.",
  "const upward = SORTS.find((name) => name === value);",
  `const downward = value.startsWith(${tsString(SORT_DESCENDING)})`,
  `  ? SORTS.find((name) => name === value.slice(${SORT_DESCENDING.length}))`,
  "  : undefined;",
  "const by = upward ?? downward;",
  "",
  "return values.length === 0",
  "  ? { issues: [] }",
  "  : values.length > 1",
  `    ? { issues: [{ path: ${tsString(SORT_PARAMETER)}, message: ${tsString(FILTER_MESSAGES.repeated)} }] }`,
  "    : by === undefined",
  `      ? { issues: [{ path: ${tsString(SORT_PARAMETER)}, message: ${tsString(SORT_MESSAGES.unknown)} }] }`,
  "      : { sort: { by, descending: upward === undefined }, issues: [] };",
  "};",
  "",
];

/**
 * A whole number as a query spells one, as a pattern's source: digits, with a
 * minus sign or without.
 *
 * Exported for the page that asks these routes, which holds what is typed
 * into one of its controls to this before it asks, so that what a person is
 * told beside a control and what the routes would have answered are decided
 * by one line. What it matches is not yet a number a record could hold: more
 * digits than a number holds exactly are refused by whoever reads it
 * (`Number.isSafeInteger`).
 *
 * The handlers that are not written in TypeScript do not match against it.
 * They read the digits themselves, by the same rule, in a function of their
 * own (`whole`, in `@formationjs/api-axum`).
 */
export const WHOLE_PATTERN = "^-?\\d+$";

/**
 * How one parameter's text is read as its field's value, as the body of an
 * arrow function whose parameter is the text.
 */
const reader = ({ name, kind }: FilterField): string => {
  const held = (value: string): string => `{ filter: { ${keyText(name)}: ${value} } }`;

  // No `default` arm: a new kind of filter has to say how it is read from text.
  switch (kind) {
    case "text":
      return `(raw) => (${held("raw")})`;
    case "boolean":
      return `(raw) => raw === "true" || raw === "false" ? ${held(`raw === "true"`)} : { message: ${tsString(FILTER_MESSAGES.boolean)} }`;
    case "integer":
      return `(raw) => WHOLE.test(raw) && Number.isSafeInteger(Number(raw)) ? ${held("Number(raw)")} : { message: ${tsString(FILTER_MESSAGES.integer)} }`;
    case "uuid":
      // Refused here where it is no uuid, which is before any repository is
      // asked: a database handed other text for a `uuid` column answers with
      // an error where it should find nothing. In lower case, the one
      // spelling a record holds one in.
      return `(raw) => UUID.test(raw) ? ${held("raw.toLowerCase()")} : { message: ${tsString(FILTER_MESSAGES.uuid)} }`;
  }
};

/**
 * A number as a query spells one, as a pattern's source: digits, with a minus
 * sign, a fraction or an exponent, or without any of them.
 *
 * Exported for the handlers that are not written in TypeScript, which match
 * the same text against it. The exponent is there because it is how a number
 * far from one is written by whoever sends it: `String(1e21)` is `1e+21`, and
 * a client that could not ask for what it holds would be the first surprise.
 *
 * It is how JSON spells a number but for noughts in front, which it takes
 * (`007`), and nothing looser in any other way (`.5`, `5.`, `+5`). What
 * is a number is then said here, once, and not by each language's own reader
 * of them, which do not agree: JavaScript's takes `0x10`, an empty string and
 * `Infinity`, and Rust's takes `inf` and `nan`.
 *
 * What it matches is not yet a number a record could hold: `1e999` is past
 * what a double is, and is refused by whoever reads it for being no finite
 * number.
 */
export const DECIMAL_PATTERN = "^-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?$";

/**
 * How one end of a range is read from text, as the body of an arrow function
 * whose parameter is the text. What it holds is filed under the parameter's
 * own name, which is the name the repository's filter has it by.
 */
const boundReader = (parameter: string, kind: RangeKind): string => {
  const held = (value: string): string => `{ filter: { ${keyText(parameter)}: ${value} } }`;
  const refused = (message: string): string => `{ message: ${tsString(message)} }`;

  // No `default` arm: a new kind of range has to say how an end of one is
  // read from text.
  switch (kind) {
    case "integer":
      // As a filter reads a whole number, to the character: `quantity=7` and
      // `quantity.from=7` are one reading of `7`.
      return `(raw) => WHOLE.test(raw) && Number.isSafeInteger(Number(raw)) ? ${held("Number(raw)")} : ${refused(FILTER_MESSAGES.integer)}`;
    case "number":
      return `(raw) => DECIMAL_NUMBER.test(raw) && Number.isFinite(Number(raw)) ? ${held("Number(raw)")} : ${refused(FILTER_MESSAGES.number)}`;
    case "date":
      return `(raw) => dated(ISO_DAY, raw) ? ${held("raw")} : ${refused(FILTER_MESSAGES.day)}`;
    case "instant":
      return `(raw) => dated(ISO_INSTANT, raw) ? ${held("toTheMillisecond(raw)")} : ${refused(FILTER_MESSAGES.instant)}`;
  }
};

/**
 * The reader of the text a field is asked to contain. It is the text as it
 * was sent, and is held to nothing a filter's text is not held to, past its
 * length: counted in code points, as every implementation counts it.
 */
const containsReader = ({ parameter }: ContainsField): string =>
  `[${tsString(parameter)}, (raw) => [...raw].length <= ${CONTAINS_MAX} ? { filter: { ${keyText(parameter)}: raw } } : { message: ${tsString(FILTER_MESSAGES.long)} }],`;

/** The two readers a range has: one for each of its ends, the least first. */
const rangeReaders = ({ kind, from, to }: RangeField): readonly string[] =>
  [from, to].map((parameter) => `[${tsString(parameter)}, ${boundReader(parameter, kind)}],`);

/**
 * What the readers of a list's query are written with, for the kinds of value
 * this list reads and no others: a pattern nothing tests is a constant nothing
 * reads, which does not compile where this code lands.
 *
 * A value is read out of a filter, an end of a range, or a cursor, and a
 * cursor holds what a place does (`placed`): so a list nothing narrows still
 * reads a date where its order goes by one.
 */
const readingHelpers = (
  resource: Resource,
  filters: readonly FilterField[],
  ranges: readonly RangeField[],
): readonly string[] => {
  const places = (kind: SortKind): boolean => listReads(resource, kind);
  const reads = (kind: RangeKind): boolean =>
    ranges.some((range) => range.kind === kind) ||
    ((kind === "date" || kind === "instant") && places(kind));

  return [
    ...(places("uuid") ? UUID_PATTERN : []),
    ...(filters.some((filter) => filter.kind === "integer") ||
    ranges.some((range) => range.kind === "integer")
      ? [
          "/** A whole number as a query spells one: digits, with a minus sign or without. */",
          `const WHOLE = /${WHOLE_PATTERN}/;`,
          "",
        ]
      : []),
    ...(reads("number")
      ? [
          "/**",
          " * A number as a query spells one: digits, with a minus sign, a fraction or an",
          " * exponent, or without. What it matches may still be past what a number is",
          " * (`1e999`), and is then refused for being no finite one.",
          " */",
          `const DECIMAL_NUMBER = /${DECIMAL_PATTERN}/;`,
          "",
        ]
      : []),
    ...(reads("date")
      ? [
          "/**",
          " * A day a calendar has, as `YYYY-MM-DD`: the 30th of February is not one. It is",
          " * the pattern a record's own days are validated by.",
          " */",
          `const ISO_DAY = /${ZOD_DATE}/;`,
          "",
        ]
      : []),
    ...(reads("instant")
      ? [
          "/**",
          " * A point in time as ISO text in UTC: such a day, a time to the second or",
          " * finer, and `Z`. It is the pattern a record's own date-times are validated by.",
          " */",
          `const ISO_INSTANT = /${ZOD_DATE_TIME}/;`,
          "",
        ]
      : []),
    ...(reads("date") || reads("instant")
      ? [
          "/**",
          " * Whether text is a date a list can be asked about: one the pattern takes, and",
          " * not in the year 0000. ISO text can spell that year and no calendar a database",
          " * keeps has it, so no record holds such a date, and a database asked about one",
          " * answers with an error where it should find nothing.",
          " */",
          "const dated = (pattern: RegExp, raw: string): boolean =>",
          '  pattern.test(raw) && !raw.startsWith("0000-");',
          "",
        ]
      : []),
    ...(reads("instant")
      ? [
          "/**",
          " * A point in time to the millisecond, in the one spelling a record holds one",
          " * in, and read as a record's own is when it is stored: rounded to the",
          " * microsecond, which is what a database keeps, and then cut to the",
          " * millisecond, which is what a record shows. So a record is in the range",
          " * written with the very text it was sent as. Cut at the third digit instead,",
          " * `.1239995` would be an end at `.123` for a record held at `.124`.",
          " *",
          " * Rounded through a double, as a database rounds: `.1259995` is a little under",
          " * the half there, and is `.125` to all of them. Read here, and not by each",
          " * repository, so that every one of them is asked the same instant.",
          " *",
          " * One that rounds up out of the year 9999 stays at that year's last",
          " * millisecond: past it there is no spelling every repository reads. Nothing",
          " * here throws.",
          " */",
          "const toTheMillisecond = (raw: string): string => {",
          'const micros = Math.round(Number(`0.${raw.slice(20, -1) || "0"}`) * 1_000_000);',
          "const rounded = new Date(",
          "  Date.parse(`${raw.slice(0, 19)}Z`) + Math.floor(micros / 1000),",
          ");",
          'const spelled = Number.isNaN(rounded.getTime()) ? "" : rounded.toISOString();',
          "",
          // Twenty-four characters is a year of four digits: a fifth is spelled
          // with a sign and two more, which is the spelling no database reads.
          "return spelled.length === 24 ? spelled : `${raw.slice(0, 19)}.999Z`;",
          "};",
          "",
        ]
      : []),
  ];
};

/**
 * How what a cursor holds for one field is read as the record's own value, as
 * the body of an arrow function whose parameter is what the cursor held: the
 * value, or `undefined` for anything no record holds there.
 *
 * Held to what a record could hold and no less, because a cursor is whatever
 * a client sends: text with a character no column takes, or a date no
 * calendar has, handed to a database is an error where it should be a place
 * with nothing after it. A uuid goes in lower case and a point in time in the
 * one spelling a record holds, which are the spellings a place is compared in.
 *
 * Text is held to having no U+0000 and to nothing else here: half a surrogate
 * pair, which no column takes either, is refused of the whole cursor before
 * any of this is asked (`cursorIn`, in what is written).
 */
const placedReader = (resource: Resource, name: string, kind: SortKind): string => {
  const field = resource.fields.find((candidate) => fieldName(candidate) === name);
  // A point in time the record holds as a `Date` is one in the place too.
  const asDate = field?.shape.kind === "date" && field.shape.encoding === "date-object";
  const read = (test: string, value: string): string =>
    `(value) => (${test} ? ${value} : undefined)`;

  // A key that is a whole number is one a record can hold exactly, where any
  // other number a place holds is whatever a record's field of numbers may.
  if (name === resource.key.name && resource.key.type === "integer") {
    return read(`typeof value === "number" && Number.isSafeInteger(value)`, "value");
  }

  // No `default` arm: a new kind of sort has to say how a place's value is read.
  switch (kind) {
    case "text":
      return read(`typeof value === "string" && !value.includes("\\u0000")`, "value");
    case "uuid":
      return read(`typeof value === "string" && UUID.test(value)`, "value.toLowerCase()");
    case "number":
      return read(`typeof value === "number" && Number.isFinite(value)`, "value");
    case "boolean":
      return read(`typeof value === "boolean"`, "value");
    case "date":
      return read(`typeof value === "string" && dated(ISO_DAY, value)`, "value");
    case "instant":
      return read(
        `typeof value === "string" && dated(ISO_INSTANT, value)`,
        asDate ? "new Date(toTheMillisecond(value))" : "toTheMillisecond(value)",
      );
  }
};

/**
 * Writing a cursor and reading one back: where a list is read on from.
 *
 * A cursor is a place written down. What a place holds is `placeFields`'s to
 * say (`@formationjs/resource`): the key of the record a page ended at, and
 * what that record holds in each field the order reads before the key. The
 * cursor is that, with the order it was made under in front, as a JSON list,
 * in hexadecimal: `[order, key, ...held]`. The order is `sort` as a query
 * spells it and null for the list's own, and a field the record holds nothing
 * in is null.
 *
 * Hexadecimal because it needs nothing a runtime may lack and nothing a URL
 * has to escape, and is the same few lines in any language: every generator
 * writes and reads this one layout. It is not meant to be read by whoever is
 * handed one, and nothing is lost if it is.
 *
 * The handlers make it, and not a repository. A place is the repository's
 * word, typed; what a client is handed is text, and whether text is a place is
 * a question about a request, which is answered here like every other.
 */
const cursorHelpers = (resource: Resource, names: ServerNames): readonly string[] => {
  const key = resource.key.name;
  const fields = placed(resource);
  const own = ownOrderFields(resource).map(({ name }) => name);
  // Where the key is one of the fields a list can be sorted by, a sort by it
  // reads nothing before the key.
  const byKey = sortFields(resource).some(({ name }) => name === key);
  // Which orders a cursor is made for, which is the model's to say
  // (`cursorOrders`). Most resources have one in every order, and then
  // nothing below asks.
  const orders = cursorOrders(resource);
  const byOffset = orders.kind === "some" ? orders.byOffset.map(({ name }) => name) : [];
  const refused = (message: string): string =>
    `{ issues: [{ path: ${tsString(AFTER_PARAMETER)}, message: ${tsString(message)} }] }`;

  // No order has a cursor: the key is text the schema holds to no length a
  // cursor has room for, and every cursor holds the key. So none is written,
  // none is read, and all that is left of reading on is saying so.
  if (orders.kind === "none") {
    return [
      "/**",
      ` * What is wrong with a query that asks to be read on from a cursor (\`${AFTER_PARAMETER}\`),`,
      " * which is that it asks: this list has no cursor, in any order. A cursor holds",
      " * the key of the record a page ended at, all of it, and comes back in a URL.",
      ` * The key here is text with no maximum length, or one over ${CURSOR_TEXT_MAX} characters,`,
      " * so a `next` could be longer than a request's head may be, which a server",
      " * refuses before any route runs. So no page says a `next`, whether or not a",
      " * record follows it, and the list is read on by `offset`, as far as `total`.",
      " *",
      " * Refused, and not passed over: a list from the start looks exactly like the",
      " * page that was asked for. And in the words every order with no cursor is",
      " * refused in, by every generator's routes: given twice, given with an",
      " * `offset`, and then that this list is read on by `offset`.",
      " */",
      `const afterOf = (query: URLSearchParams): readonly ${names.issueType}[] => {`,
      `const values = query.getAll(${tsString(AFTER_PARAMETER)});`,
      "",
      "return values.length === 0",
      "  ? []",
      "  : values.length > 1",
      `    ? [{ path: ${tsString(AFTER_PARAMETER)}, message: ${tsString(FILTER_MESSAGES.repeated)} }]`,
      `    : query.has("offset")`,
      `      ? [{ path: ${tsString(AFTER_PARAMETER)}, message: ${tsString(CURSOR_MESSAGES.offset)} }]`,
      `      : [{ path: ${tsString(AFTER_PARAMETER)}, message: ${tsString(CURSOR_MESSAGES.byOffset)} }];`,
      "};",
      "",
    ];
  }

  return [
    ...(byOffset.length === 0
      ? []
      : [
          "/**",
          " * Whether a list in this order is read on by `offset` alone, and never from a",
          " * cursor. A cursor holds what the last record of a page holds in the sort",
          " * field, all of it, and comes back in a URL. Text with no maximum length, or",
          ` * one over ${CURSOR_TEXT_MAX} characters, would make a \`next\` longer than a request's head`,
          " * may be, which a server refuses before any route runs. So a page in such an",
          " * order says no `next`, whether or not a record follows it, and `after` is",
          " * refused there.",
          " */",
          `const offsetOnly = (sort: ${names.sortType} | undefined): boolean =>`,
          `  sort !== undefined && (${byOffset.map((name) => `sort.by === ${tsString(name)}`).join(" || ")});`,
          "",
        ]),
    "/**",
    " * What a cursor may hold for each field a place has, each read as the record's",
    " * own value, or as `undefined` where it is nothing a record holds there. Held",
    " * to that because a cursor is whatever a client sends: a database handed text",
    " * with a character no column takes, or a date no calendar has, answers with an",
    " * error where it should find a place with nothing after it.",
    " */",
    `const PLACED: Readonly<Record<keyof ${names.placeType}, (value: unknown) => unknown>> = {`,
    ...fields.map(({ name, kind }) => `${keyText(name)}: ${placedReader(resource, name, kind)},`),
    "};",
    "",
    "/**",
    " * What the list's own order reads of a record before its key: the repository's",
    own.length === 0
      ? " * `inOrder`, which goes by the key alone."
      : " * `inOrder`, which goes by when a record was made.",
    " */",
    `const OWN_ORDER: readonly (keyof ${names.placeType})[] = [${own.map((name) => tsString(name)).join(", ")}];`,
    "",
    "/**",
    " * The fields a place in an order holds beside the key, in the order a cursor",
    " * has them: the list's own, or the one field a sort is by. A sort by the key",
    " * reads nothing before it.",
    " */",
    `const heldIn = (sort: ${names.sortType} | undefined): readonly (keyof ${names.placeType})[] =>`,
    byKey
      ? `  sort === undefined ? OWN_ORDER : sort.by === ${tsString(key)} ? [] : [sort.by];`
      : "  sort === undefined ? OWN_ORDER : [sort.by];",
    "",
    "/**",
    ` * An order as \`${SORT_PARAMETER}\` spells it, and null for the list's own: what a cursor says it`,
    " * was made under.",
    " */",
    `const orderOf = (sort: ${names.sortType} | undefined): string | null =>`,
    `  sort === undefined ? null : \`\${sort.descending === true ? ${tsString(SORT_DESCENDING)} : ""}\${sort.by}\`;`,
    "",
    "/**",
    " * A cursor for the place of a record in an order: the order, the record's key",
    " * and what it holds in each field the order reads, as a JSON list in",
    " * hexadecimal. Nothing a URL has to escape, and nothing whoever is handed it",
    " * is meant to read: it is handed back as it came.",
    ...(byOffset.length === 0
      ? []
      : [
          " *",
          " * Not asked for in an order `offsetOnly` names: what it would hold there has",
          " * no length a URL is sure to take.",
        ]),
    " */",
    `const cursorOf = (sort: ${names.sortType} | undefined, record: ${names.recordType}): string =>`,
    "  Array.from(",
    "    new TextEncoder().encode(",
    "      JSON.stringify([",
    "        orderOf(sort),",
    `        ${access("record", key)},`,
    "        ...heldIn(sort).map((name) => record[name] ?? null),",
    "      ]),",
    "    ),",
    `    (byte) => byte.toString(16).padStart(2, "0"),`,
    `  ).join("");`,
    "",
    "/**",
    " * The list a cursor spells, or `undefined` for text that is no cursor: anything",
    " * but hexadecimal, bytes that are not UTF-8, text that is not JSON, and JSON",
    " * that is not a list of plain values with an order in front.",
    " *",
    " * A plain value is null, true or false, a number there is, or text that is",
    " * text. Half a surrogate pair is not, and JSON can spell both that and a number",
    " * past what a number is (`1e999`). A reader of JSON in another language",
    " * refuses the two outright, so they are refused here, of the whole cursor and",
    " * before anything is made of it: every generator's routes then say the same",
    " * of the same text.",
    " */",
    "const cursorIn = (text: string): readonly unknown[] | undefined => {",
    "if (!/^(?:[0-9a-f]{2})+$/.test(text)) return undefined;",
    "",
    "// Both of these throw for what they cannot read, and nothing a client sends is",
    "// thrown out of a handler: so this is where it is caught.",
    "try {",
    "const read: unknown = JSON.parse(",
    `new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(`,
    "Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)),",
    "),",
    ");",
    "",
    "const plain = (value: unknown): boolean =>",
    "  value === null ||",
    `  typeof value === "boolean" ||`,
    `  (typeof value === "number" && Number.isFinite(value)) ||`,
    `  (typeof value === "string" && !/\\p{Cs}/u.test(value));`,
    "",
    "return Array.isArray(read) &&",
    "  read.every(plain) &&",
    `  (read[0] === null || typeof read[0] === "string")`,
    "  ? read",
    "  : undefined;",
    "} catch {",
    "return undefined;",
    "}",
    "};",
    "",
    "/**",
    " * The place a cursor's list names in an order, or `undefined` where it is none:",
    " * more or fewer values than the order reads, or one no record could hold. A",
    " * null is a record that holds nothing in the field, which a place leaves out.",
    " */",
    "const placeIn = (",
    `  sort: ${names.sortType} | undefined,`,
    "  read: readonly unknown[],",
    `): ${names.placeType} | undefined => {`,
    "const names = heldIn(sort);",
    `const key = PLACED${isIdentifierKey(key) ? `.${key}` : `[${tsString(key)}]`}(read[1]);`,
    "const held = names.flatMap((name, at) => {",
    "const value = read[at + 2];",
    "",
    "return value === null ? [] : [[name, PLACED[name](value)] as const];",
    "});",
    "",
    "return read.length !== names.length + 2 ||",
    "  key === undefined ||",
    "  held.some(([, value]) => value === undefined)",
    "  ? undefined",
    "  : // Each value was read by its own field's reader, just above, which is what",
    "    // makes this a place: the one cast the reading of a cursor needs.",
    `    (Object.fromEntries([[${tsString(key)}, key], ...held]) as ${names.placeType});`,
    "};",
    "",
    "/**",
    " * Where a list's query asks to be read on from: nowhere, a place in the order",
    ` * asked for, or what is wrong with the asking. \`${AFTER_PARAMETER}\` is a cursor, which is what a`,
    " * page answered as its `next`. One that cannot be read is refused and not passed",
    " * over, and so is one made under another order than the one now asked for: a",
    " * list from a place nobody named looks exactly like an answer.",
    " *",
    " * A cursor is not signed, and that is deliberate. It names a place in a list",
    " * and grants nothing: whoever writes one of their own has asked for the records",
    " * after some place, which a filter could have asked for as well, and is",
    " * answered with what this list would show them anyway. So it is read as",
    " * anything else a client sends is, held to what a record could hold before a",
    " * repository sees it, and nothing is trusted for having been in one.",
    " *",
    " * What reading on promises is this much. A list read from `next` to `next`",
    " * shows once every record that was there when the reading began and is still",
    " * there. A record written meanwhile may be shown or not: under a `sort` by a",
    " * field the write changes it takes its new place, and in the list's own order",
    ...NEW_RECORD_NOTES[newRecordPlace(resource)],
    ...(byOffset.length === 0
      ? []
      : [
          " *",
          " * Under an order with no cursor (`offsetOnly`) any `after` is refused, and in",
          " * words that say how such a list is read on: no page there gave one.",
        ]),
    " */",
    "const afterOf = (",
    "  query: URLSearchParams,",
    `  sort: ${names.sortType} | undefined,`,
    `): Readonly<{ after?: ${names.placeType}; issues: readonly ${names.issueType}[] }> => {`,
    `const values = query.getAll(${tsString(AFTER_PARAMETER)});`,
    `const read = cursorIn(values[0] ?? "");`,
    "const made = read !== undefined && read[0] === orderOf(sort);",
    "const after = read !== undefined && made ? placeIn(sort, read) : undefined;",
    "",
    "return values.length === 0",
    "  ? { issues: [] }",
    "  : values.length > 1",
    `    ? ${refused(FILTER_MESSAGES.repeated)}`,
    "    : // Two ways to say where a page starts, and neither is taken over the other.",
    `      query.has("offset")`,
    `      ? ${refused(CURSOR_MESSAGES.offset)}`,
    ...(byOffset.length === 0
      ? []
      : ["      : offsetOnly(sort)", `      ? ${refused(CURSOR_MESSAGES.byOffset)}`]),
    "      : read === undefined",
    `        ? ${refused(CURSOR_MESSAGES.unreadable)}`,
    "        : !made",
    `          ? ${refused(CURSOR_MESSAGES.order)}`,
    "          : after === undefined",
    `            ? ${refused(CURSOR_MESSAGES.unreadable)}`,
    "            : { after, issues: [] };",
    "};",
    "",
  ];
};

/** Whether a name can be read off an object with a dot. */
const isIdentifierKey = (name: string): boolean => keyText(name) === name;

/**
 * Reading a list's query. Every parameter is accounted for, the ones that page
 * apart: a filter that was misspelled and passed over would be answered with
 * every record, which looks exactly like an answer.
 *
 * The query is read here and not by the framework, from the text of the URL.
 * Three frameworks read a query three ways (a parameter given twice is a list
 * to one and its first value to another, `a[b]=1` is an object to a third),
 * and "which parameters were sent" has to be one answer.
 */
const queryHelpers = (resource: Resource, names: ServerNames): readonly string[] => {
  const filters = filterFields(resource);
  const ranges = rangeFields(resource);
  const searched = containsFields(resource);
  const asked = ["[...new Set(query.keys())]", `.filter((name) => ${paging})`];

  return [
    "/** What follows the first `?` of a URL: its query, as the request spelled it. */",
    "const queryOf = (url: string): string =>",
    `  url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";`,
    "",
    ...sortHelpers(resource, names),
    ...readingHelpers(resource, filters, ranges),
    ...cursorHelpers(resource, names),
    ...(!narrowsList(resource)
      ? [
          "/**",
          " * What is wrong with a list's query. Nothing narrows this list, so any",
          " * parameter but the ones that page and sort it is a question it cannot answer,",
          " * and one passed over would be answered with every record, as if it had been.",
          " */",
          `const unanswerable = (query: URLSearchParams): readonly ${names.issueType}[] =>`,
          ...asked,
          `.map((name) => ({ path: name, message: ${tsString(FILTER_MESSAGES.unknown)} }));`,
          "",
        ]
      : [
          "/** What one parameter was read as: part of a filter, or why it is none. */",
          `type Narrowing = Readonly<{ filter: ${names.filterType} }> | Readonly<{ message: string }>;`,
          "",
          "/**",
          " * The parameters this list is narrowed by, each with how its text is read. A",
          " * `Map` and not an object, so that `?constructor=` is looked for among these",
          " * names and nowhere else.",
          ...(ranges.length === 0
            ? []
            : [
                " *",
                ` * One that ends \`${RANGE_FROM}\` or \`${RANGE_TO}\` is an end of a range: the least a record may`,
                " * hold in the field named before it, or the most, that value included. It is",
                " * read as the field's own kind of value and filed under its own name. A field",
                " * that has no range has no such parameter here, and one sent is refused like",
                " * any other name this list does not have.",
              ]),
          ...(searched.length === 0
            ? []
            : [
                " *",
                ` * One that ends \`${CONTAINS}\` is text the field named before it contains, A to`,
                ` * Z in either case and nothing else folded, up to ${CONTAINS_MAX} characters of it.`,
              ]),
          " */",
          "const FILTERS: ReadonlyMap<string, (raw: string) => Narrowing> = new Map<",
          "  string,",
          "  (raw: string) => Narrowing",
          ">([",
          ...filters.map((filter) => `[${tsString(filter.name)}, ${reader(filter)}],`),
          ...ranges.flatMap(rangeReaders),
          ...searched.map(containsReader),
          "]);",
          "",
          "/**",
          " * What a list's query narrows it to, and what is wrong with the query: a",
          " * parameter this list does not have, one given more than once, a value its",
          " * field could not hold. Every parameter but the ones that page and sort is",
          " * accounted for, because a filter that was misspelled and passed over is",
          " * answered with every record, as if it had been asked for.",
          " */",
          "const narrowed = (",
          "  query: URLSearchParams,",
          `): Readonly<{ filter: ${names.filterType}; issues: readonly ${names.issueType}[] }> => {`,
          "const read = ",
          ...asked,
          ".map((name) => {",
          "const values = query.getAll(name);",
          `const value = values[0] ?? "";`,
          "const reader = FILTERS.get(name);",
          "",
          "return {",
          "name,",
          "...(reader === undefined",
          `? { message: ${tsString(FILTER_MESSAGES.unknown)} }`,
          ": values.length > 1",
          `? { message: ${tsString(FILTER_MESSAGES.repeated)} }`,
          "// No column holds U+0000, so no record holds this value, and a database",
          "// asked for it answers with an error where it should find nothing.",
          `: value.includes("\\u0000")`,
          `? { message: ${tsString(FILTER_MESSAGES.unstorable)} }`,
          ": reader(value)),",
          "};",
          "});",
          "",
          "return {",
          `filter: read.reduce<${names.filterType}>(`,
          `(filter, entry) => ("filter" in entry ? { ...filter, ...entry.filter } : filter),`,
          "{},",
          "),",
          "issues: read.flatMap((entry) =>",
          `"message" in entry ? [{ path: entry.name, message: entry.message }] : [],`,
          "),",
          "};",
          "};",
          "",
        ]),
  ];
};

/**
 * What a revise validates, and what it answers when it could not write.
 *
 * A revise is a replace whose body is put together here: the record's own
 * fields as it holds them, with the fields the request names in their place.
 * The whole is then validated as any replace is, so a rule between two fields
 * is held to even when a request names only one of them, and a default is
 * applied to a field that was blanked and never to one that was left alone.
 *
 * Only a record's own, top-level fields are put in place. A nested object the
 * request names replaces the one held, whole: merging inside it would need a
 * way to say "remove this", and null there is a value a document can hold.
 */
const revising = (
  resource: Resource,
  names: ServerNames,
  // Whether whoever follows the list is told that a record was changed (`tellsOf`).
  changes: boolean,
): readonly string[] => {
  const sent = inputFields(resource).map(fieldName);
  // What a record holds that no body sets: the server's fields, and a key the
  // schema does not declare.
  const owned = [
    ...(resource.key.origin === "added" ? [resource.key.name] : []),
    ...resource.managed.map((entry) => entry.name),
  ].filter((name) => !sent.includes(name));
  // Where every record has the field and null is one of its values, null is
  // what was asked for. Anywhere else it is the blank.
  const keepsNull = inputFields(resource)
    .filter((field) => holdsNull(field) && requiredInRecord(field))
    .map(fieldName);
  const blank =
    keepsNull.length === 0
      ? "([, value]) => value !== null"
      : `([name, value]) => value !== null || ${keepsNull.map((name) => `name === ${tsString(name)}`).join(" || ")}`;

  return [
    ...(owned.length === 0
      ? []
      : [
          "/** What a record holds that no body sets, and so no revise starts from. */",
          `const OWNED: readonly string[] = ${jsonText(owned)};`,
          "",
        ]),
    "/**",
    " * What a revise validates: the record's own fields as it holds them, with the",
    " * fields the body names put in their place. A field the body leaves out is",
    " * kept. One it sends as null is blanked: left out where a record may leave it",
    ...(keepsNull.length === 0
      ? [" * out, which is refused where every record has to have it."]
      : [" * out, and null where every record has it and null is one of its values."]),
    " *",
    " * Only top-level fields are put in place: an object the body names replaces",
    " * the one held, whole.",
    " */",
    "const revisedBy = (",
    `  current: ${names.recordType},`,
    "  body: Readonly<Record<string, unknown>>,",
    "): Readonly<Record<string, unknown>> =>",
    "Object.fromEntries(",
    "Object.entries(",
    "Object.fromEntries([",
    owned.length === 0
      ? "...Object.entries(current),"
      : "...Object.entries(current).filter(([name]) => !OWNED.includes(name)),",
    "...Object.entries(body),",
    "]),",
    `).filter(${blank}),`,
    ");",
    "",
    "/** What a revise came to, as an answer. */",
    `const revisedAs = (${changes ? "tellChanged: () => void, " : ""}revision: ${names.revisionType}<${names.answerType}>): ${names.answerType} => {`,
    "// No `default`: a new way for a revise to end has to be answered here.",
    "switch (revision.kind) {",
    `case "revised":`,
    ...(changes
      ? [
          "// Whoever asked to be told of changes looks for it now. That there is one is",
          "// all they are told, as of a create.",
          "tellChanged();",
          "",
        ]
      : []),
    "return { status: 200, body: revision.record, etag: versionOf(revision.record) };",
    `case "refused":`,
    "return revision.refusal;",
    `case "missing":`,
    "return NOT_FOUND;",
    `case "contended":`,
    "return CONTENDED;",
    ...(dangles(resource) ? [`case "dangling":`, "return astray(revision.field);"] : []),
    ...(unshared(resource) ? [`case "taken":`, "return shared(revision.field);"] : []),
    "}",
    "};",
    "",
  ];
};

/**
 * `versionOf`, as a module declares it for a record of one type. Exported for
 * the module that answers GraphQL, which says the version of each record of a
 * list and has only the record to make it from: a tag made there by any other
 * lines would be one the handlers refuse.
 */
export const versionLines = (recordType: string): readonly string[] => [
  `const versionOf = (record: ${recordType}): string =>`,
  '  `"${new TextEncoder()',
  "    .encode(JSON.stringify(record))",
  "    .reduce(",
  "      (hash, byte) => BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n),",
  "      0xcbf29ce484222325n,",
  "    )",
  "    .toString(16)",
  '    .padStart(16, "0")}"`;',
];

/**
 * A record's version, and what holds a write to one.
 *
 * The version is made from the record as it is answered and is kept nowhere.
 * A row's own version (`xmin`) would do for one repository; this does for any,
 * a hand-written one included, and the repository type says nothing about
 * versions at all. Writing back the very record that was read is also no lost
 * save, which a row's version would refuse.
 *
 * FNV-1a, because it is a dozen characters of arithmetic in any language and
 * needs no library: the Rust output makes the same tag from the same bytes.
 * Not the same tag for the same record, though, and nothing says it does: the
 * bytes are the record's JSON as each service writes it, fields in the order
 * its repository hands them over, and a tag is only ever compared by the
 * service that made it with one it makes of the record it holds now. It
 * tells a record from what it was. It is not a secret, and a caller who wants
 * to write over a record regardless only has to leave the header out.
 */
const versioning = (resource: Resource, names: ServerNames): readonly string[] => [
  ...(versions(resource)
    ? [
        "/**",
        " * A record's version: a tag made from the record as it is answered, which goes",
        " * out as its `ETag`. Two answers carry one tag exactly when they carry one",
        " * record, so a client that sends a tag back is saying which record it read.",
        " * It is made from the record and held nowhere, so no repository has to keep",
        " * one. It is a tag of the record as this service writes it out, and is good",
        " * for this service over the repository it runs on: another may write the",
        " * same fields in another order, and tag them otherwise. (FNV-1a over the",
        " * record's JSON, 64 bits: enough to tell a record from what it was, and not",
        " * a secret.)",
        " */",
        ...versionLines(names.recordType),
        "",
      ]
    : []),
  ...(conditional(resource)
    ? [
        "/**",
        " * Whether what a request's `If-Match` held names the record as it is held now.",
        " * `*`, alone, names any record there is. Anything else is a list of tags as",
        " * HTTP writes one, each in its quotes, and is read as that or as nothing: a",
        " * comma inside a tag's quotes is part of the tag, so text cut at every comma",
        ' * found a `*` in the one tag `"a,*,b"` and wrote over a record it did not',
        " * name. A tag is compared without the `W/` that a proxy which compresses an",
        " * answer puts before it: that changes how the record was written out, and",
        " * not the record.",
        " *",
        " * The record's version is worked out once, and only for a header that is a",
        " * list of tags: it is the record written out and hashed, and asked of every",
        " * tag in turn it was that as many times as the header had tags.",
        " *",
        " * A header that holds anything but printable ASCII, spaces and tabs names",
        " * nothing, and the blanks about a `*` are those two alone. The Rust output",
        " * cannot read such a header as text at all, and `trim` took \\xa0 for a",
        " * blank: `\\xa0*` wrote over any record here and was refused there.",
        " */",
        // The pattern is written where it is asked and not as a constant of the
        // module: a constant's name is one more that no resource could be called.
        // The version is bound before the tags are gone through, and not asked
        // for inside what goes through them. Not `includes(versionOf(record))`,
        // which asks once too: over `match(...) ?? []` it does not compile, the
        // empty list being one of nothing and `includes` then taking nothing.
        `const matches = (ifMatch: string, record: ${names.recordType}): boolean => {`,
        "if (!/^[\\t\\x20-\\x7e]*$/.test(ifMatch)) return false;",
        // One pattern from the start of the header, and not the header with its
        // blanks taken off and then compared: a pattern for the blanks at an end
        // is tried from every blank of a run of them, which for the sixteen
        // thousand a header may hold was a seventh of a second of one request.
        "if (/^[ \\t]*\\*[ \\t]*$/.test(ifMatch)) return true;",
        'if (!/^[ \\t]*(?:W\\/)?"[^"]*"[ \\t]*(?:,[ \\t]*(?:W\\/)?"[^"]*"[ \\t]*)*$/.test(ifMatch)) return false;',
        "",
        "const version = versionOf(record);",
        "",
        'return (ifMatch.match(/"[^"]*"/g) ?? []).some((tag) => tag === version);',
        "};",
        "",
        "// The record is not the one the request says was read: someone has written to it",
        "// since. Nothing was written, and what is held now is a read away.",
        `const CHANGED: ${names.answerType} = { status: 412, body: { error: "changed" } };`,
        "",
        "// A record written to, by someone else, every time a write was about to go over",
        "// it. Nothing was written, and the request can be sent again as it is.",
        `const CONTENDED: ${names.answerType} = { status: 409, body: { error: "conflict" } };`,
        "",
      ]
    : []),
];

/** What refuses a validated body storage could not hold, as one expression: see `refuse`. */
const unheld = (resource: Resource): string => {
  const checks = [
    "unstorable(parsed.data)",
    ...(storedDates(resource).length > 0 ? ["undatable(parsed.data)"] : []),
  ];

  return checks.length === 1
    ? (checks[0] ?? "")
    : `[${checks.map((check) => `...${check}`).join(", ")}]`;
};

/**
 * What answers a list as CSV: whether a request asked for it, and the file.
 *
 * The Rust output writes the same bytes for the same records (`emit-handlers`
 * in `@formationjs/api-axum`), and `examples/golden-rust` holds the two to
 * each other. Every rule here is written so that it can be written there too:
 * a header read as ASCII or not at all, a number as the JSON answer writes it.
 *
 * A record is written out as its JSON first and its cells read off that, so a
 * cell says what the JSON answer says of the same field and nothing else: a
 * `Date` a validator made is the text it is sent as, and a field left out is
 * an empty cell.
 */
/** What the reading of an `Accept` header says of itself where a list can be followed too. */
const weighingNote: readonly string[] = [
  " * How a request's `Accept` header weighs a type, or `undefined` for a request",
  " * with no such header or with one that cannot be read. Two questions are asked",
  " * through it, by `asksForCsv` and `asksForEvents`. What is said here of CSV is as",
  " * true of the other.",
  " *",
];

/**
 * What the handlers module answers a list asked for as CSV with: whether it was
 * asked for (`asksForCsv`) and the file (`csvOf`), with what they stand on.
 * Exported so that its tests can run it, as no assertion about its text could
 * show what it writes.
 */
export const csvHelpers = (resource: Resource, names: ServerNames): readonly string[] => {
  const spelled = csvSpelled(resource);

  return [
    "/**",
    " * How many records a list answered as CSV holds when it is not told, and the",
    " * most it will. Far past a page: a file of the records is asked for to have all",
    " * of them, and one cut at 50 would look whole and not be. Bounded all the same,",
    " * so that one request cannot have a table of any size written out at once. A",
    " * list longer than this says so in `X-Total-Count`, and is had in parts with",
    " * `offset`.",
    " */",
    `const CSV_LIMIT = ${CSV_LIMIT};`,
    "",
    "/** The columns of the CSV: a record's fields, in the order its JSON has them. */",
    `const COLUMNS: readonly string[] = [${csvColumns(resource).map(tsString).join(", ")}];`,
    "",
    ...(spelled.length === 0
      ? []
      : [
          "/**",
          " * The columns that may hold text or something else, which a file taken in",
          " * reads as JSON for that reason: text in one is written as its JSON, in",
          " * quotes (`jsonCell`), so that it is read back as the text it was.",
          " */",
          `const AS_JSON: readonly string[] = [${spelled.map(tsString).join(", ")}];`,
          "",
        ]),
    "/**",
    ...(follows(resource) ? weighingNote : []),
    ` * Whether a request's \`Accept\` header asks for the list as CSV: it names`,
    ` * \`${CSV_MEDIA_TYPE}\`, in any case and whatever parameters it has, with a weight above`,
    " * nothing, and does not weigh JSON more. A type with a wildcard in it is never",
    " * a request for CSV: a client that has always been answered JSON goes on being",
    " * answered JSON.",
    " *",
    " * A weight is `q=` and a number from 0 to 1 with up to three decimals, read",
    " * here in thousandths so that nothing is compared as a fraction. An entry with",
    " * none weighs 1, and so does one whose weight is not written that way. An",
    " * entry that states two weighs the less of them: `q=1;q=0` still says",
    ' * "anything but this", as it always has here. A type named twice weighs the',
    " * most it was given.",
    " *",
    // The widest wildcard is said in words: written out, it would end this
    // comment in the module it is written into.
    " * JSON's weight is what the header gives `application/json`, or failing that",
    " * any `application` type, or failing that any type at all: JSON is what",
    " * anything else is answered with, so a wildcard speaks for it, the nearer one",
    " * first. Named by none of them it weighs nothing. So a header of",
    " * `application/json, text/csv;q=0.1` is answered JSON, which it prefers, where",
    " * every entry that named CSV used to be taken for a request for it.",
    " *",
    " * The header is cut at the commas and semicolons that are outside quotes. A",
    ' * parameter may hold either in quotes (`ext="a,b"`), and cut at every comma',
    " * the entry ended there: a weight of nothing after it was read as some other",
    " * entry's. A header with a quote that is never closed is read as none, since",
    " * there is no telling where its entries end.",
    " *",
    " * A header that holds anything but printable ASCII, spaces and tabs is read as",
    " * none. The Rust output cannot read such a header as text at all, and the two",
    " * must not answer one request in two ways.",
    " */",
    // Where the list can be followed as well, two questions are asked of the
    // header, and the reading of it is a function of its own for both. The
    // comment above is then that function's, and holds as it stands.
    follows(resource)
      ? "const weighing = (accept: string | undefined): ((type: string) => number | undefined) | undefined => {"
      : "const asksForCsv = (accept: string | undefined): boolean => {",
    "if (",
    "accept === undefined ||",
    "!/^[\\t\\x20-\\x7e]*$/.test(accept) ||",
    '!/^(?:[^"]|"(?:[^"\\\\]|\\\\.)*")*$/.test(accept)',
    ") {",
    follows(resource) ? "return undefined;" : "return false;",
    "}",
    "",
    "// Each entry as the type it names and its weight, in thousandths.",
    'const entries = (accept.match(/(?:[^",]|"(?:[^"\\\\]|\\\\.)*")+/g) ?? []).map((entry) => {',
    "// Every piece between its semicolons, an empty one too: what is before the",
    "// first is the type, and `;text/csv` names none. Left out, the empty piece",
    "// made the parameter after it the type.",
    'const [type = "", ...parameters] = (`;${entry}`.match(/;(?:[^";]|"(?:[^"\\\\]|\\\\.)*")*/g) ?? []).map(',
    "// The blanks at its end are asked for after a character that is not one. Asked",
    "// for alone they are looked for from every blank of a run, and that took time",
    "// that grew as the square of a long run's length.",
    '(part) => part.slice(1).replace(/^[ \\t]+/, "").replace(/([^ \\t])[ \\t]+$/, "$1"),',
    ");",
    "// The least of the weights an entry states, and 1 where it states none. One",
    "// weight is all HTTP gives an entry: of two, a weight of nothing is the one",
    "// that is believed, as it was when only that weight was looked for.",
    "const weight = parameters",
    ".flatMap((parameter) => {",
    "const stated = /^q=(?:(1)(?:\\.0{0,3})?|0(?:\\.(\\d{0,3}))?)$/i.exec(parameter);",
    "",
    "return stated === null",
    "? []",
    ': [stated[1] === undefined ? Number((stated[2] ?? "").padEnd(3, "0")) : 1000];',
    "})",
    ".reduce((least, stated) => Math.min(least, stated), 1000);",
    "",
    "return { type: type.toLowerCase(), weight };",
    "});",
    "// The most a type was given, or nothing where no entry names it.",
    follows(resource)
      ? "return (type) =>"
      : "const weightOf = (type: string): number | undefined =>",
    "entries",
    ".filter((entry) => entry.type === type)",
    ".reduce<number | undefined>(",
    "(most, entry) => (most === undefined || entry.weight > most ? entry.weight : most),",
    "undefined,",
    ");",
    ...(follows(resource)
      ? [
          "};",
          "",
          "/** What a header read that way gives JSON. */",
          "const jsonWeight = (weightOf: (type: string) => number | undefined): number =>",
          '  weightOf("application/json") ?? weightOf("application/*") ?? weightOf("*/*") ?? 0;',
          "",
          "/** Whether a request asks for the list as CSV: it names it, and does not weigh JSON more. */",
          "const asksForCsv = (accept: string | undefined): boolean => {",
          "const weightOf = weighing(accept);",
          `const csv = weightOf?.(${tsString(CSV_MEDIA_TYPE)}) ?? 0;`,
          "",
          "return weightOf !== undefined && csv > 0 && csv >= jsonWeight(weightOf);",
          "};",
          "",
          ...asksForEvents(CSV_MEDIA_TYPE),
        ]
      : [
          `const csv = weightOf(${tsString(CSV_MEDIA_TYPE)}) ?? 0;`,
          'const json = weightOf("application/json") ?? weightOf("application/*") ?? weightOf("*/*") ?? 0;',
          "",
          "return csv > 0 && csv >= json;",
          "};",
          "",
        ]),
    "/**",
    " * What a spreadsheet takes a cell for a formula by, where the cell starts with",
    " * it: `=`, `+`, `-` and `@`, and a tab or a carriage return before one. Such a",
    " * cell, made from text, has a `'` put before it and is quoted, so that a",
    " * spreadsheet shows it and runs nothing: OWASP's defence against CSV",
    " * injection, for a value somebody typed that a person who opens the file did",
    " * not. A number or a true or false is never one, `-5` among them: it is",
    " * written as it is.",
    " *",
    " * Text that has quotes of its own before one of them is guarded as well,",
    " * though no spreadsheet would run it. Whatever reads such a file back in as",
    " * records takes one quote off text that starts as this says, and has what was",
    " * written: left unguarded, `'=1` in the file would be read back as `=1`,",
    " * whether it was written as that or as `'=1`.",
    " */",
    "const FORMULA = /^'*[=+\\-@\\t\\r]/;",
    "",
    "/**",
    " * Text that is read back as something else unless it is quoted: one that holds",
    " * a quote, a comma or a line break, one that starts or ends with a space, which",
    " * a reader may trim, and none at all, which would be read as nothing.",
    " */",
    'const UNQUOTED = /[",\\r\\n]|^ | $|^$/;',
    "",
    "/** Text as a cell: guarded where it would be a formula, and quoted where it has to be. */",
    "const textCell = (text: string): string => {",
    "const guarded = FORMULA.test(text) ? `'${text}` : text;",
    "",
    'return guarded !== text || UNQUOTED.test(guarded) ? `"${guarded.replace(/"/g, \'""\')}"` : guarded;',
    "};",
    "",
    "/**",
    " * A value as a cell, as the record's JSON holds it. Nothing (null, or no value",
    ' * at all) is an empty cell, and empty text is `""`, so the two are told apart.',
    " * A number and a true or false are written as the JSON writes them, unquoted.",
    " * A list or an object is its JSON, as text.",
    " */",
    "const cell = (value: unknown): string =>",
    "value === undefined || value === null",
    `? ""`,
    `: typeof value === "number" || typeof value === "boolean"`,
    "? String(value)",
    `: textCell(typeof value === "string" ? value : JSON.stringify(value));`,
    "",
    ...(spelled.length === 0
      ? []
      : [
          "/**",
          " * A value as a cell of a column that is read back as JSON. Text is its JSON,",
          " * in quotes: bare, `5` would come back a number and `open` would be refused.",
          " * It starts with a quote, so no spreadsheet takes it for a formula and it has",
          " * no guard put before it. Anything else is written as it is anywhere.",
          " */",
          "const jsonCell = (value: unknown): string =>",
          'cell(typeof value === "string" ? JSON.stringify(value) : value);',
          "",
        ]),
    "/**",
    " * The records as CSV: a byte order mark, which is how a spreadsheet knows the",
    " * file is UTF-8, then a row naming the columns, then a row for each record.",
    " * Every row ends with CR LF, the last one too.",
    " *",
    " * Each record is read as its JSON, and each cell is looked up by its column in",
    " * a `Map`, so that a column named `constructor` is looked for among the",
    " * record's fields and nowhere else.",
    " */",
    `const csvOf = (records: readonly ${names.recordType}[]): string =>`,
    "`\\uFEFF${[",
    "COLUMNS.map(textCell),",
    "...records.map((record) => {",
    "const written = new Map(Object.entries(JSON.parse(JSON.stringify(record)) as object));",
    "",
    spelled.length === 0
      ? "return COLUMNS.map((column) => cell(written.get(column)));"
      : "return COLUMNS.map((column) => AS_JSON.includes(column) ? jsonCell(written.get(column)) : cell(written.get(column)));",
    "}),",
    "]",
    '.map((row) => `${row.join(",")}\\r\\n`)',
    `.join("")}\`;`,
    "",
  ];
};

const helpers = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => [
  ...(supports(resource, "list")
    ? [
        `const DEFAULT_LIMIT = ${DEFAULT_LIMIT};`,
        `const MAX_LIMIT = ${MAX_LIMIT};`,
        "",
        "/** A whole number from a query parameter, or the fallback when it is absent or not one. */",
        "const wholeNumber = (raw: string | null, fallback: number): number => {",
        `const parsed = raw === null || raw.trim() === "" ? Number.NaN : Number(raw);`,
        "",
        "return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;",
        "};",
        "",
        ...queryHelpers(resource, names),
        ...csvHelpers(resource, names),
      ]
    : []),
  ...(refusesRequests(resource)
    ? [
        `const rejected = (issues: readonly ${names.issueType}[]): ${names.answerType} => ({`,
        "  status: 422,",
        `  body: { error: "invalid", issues },`,
        "});",
        "",
      ]
    : []),
  ...(dangles(resource)
    ? [
        "// What is said of a field that holds the key of a record there is not.",
        `const NO_SUCH: Readonly<Record<${names.referenceType}, string>> = {`,
        ...pointingFields(resource).map(
          (reference) =>
            `${keyText(reference.field)}: ${tsString(`There is no ${nounOf(reference.to)} with this key`)},`,
        ),
        "};",
        "",
        "/**",
        " * A write that names a record there is not, as an answer. What is wrong with",
        " * the request is the field, so it is answered as any other value that cannot",
        " * be held is: a form shows it where the value was typed.",
        " */",
        `const astray = (field: ${names.referenceType}): ${names.answerType} =>`,
        "  rejected([{ path: field, message: NO_SUCH[field] }]);",
        "",
      ]
    : []),
  ...(unshared(resource)
    ? [
        "// What is said of a field whose value another record has. Not which record, and",
        "// not the value: the sender has it, and a log of answers need not.",
        `const SHARED: Readonly<Record<${names.uniqueType}, string>> = {`,
        ...(resource.uniques ?? []).map(
          (unique) => `${keyText(unique.field)}: ${tsString(takenMessage(unique))},`,
        ),
        "};",
        "",
        "/**",
        " * A write of a value another record has, as an answer. It is the field that is",
        " * wrong with the request, as where a field names a record there is not, so a",
        " * form shows it where the value was typed. A 409 would say it of the record.",
        " */",
        `const shared = (field: ${names.uniqueType}): ${names.answerType} =>`,
        "  rejected([{ path: field, message: SHARED[field] }]);",
        "",
      ]
    : []),
  ...(addressesOne(resource)
    ? [
        ...keyHelper(resource, names),
        `const NOT_FOUND: ${names.answerType} = { status: 404, body: { error: "not_found" } };`,
        "",
      ]
    : []),
  ...versioning(resource, names),
  ...(readsBody(resource)
    ? [
        "/**",
        " * What a binding passes in place of a body that was not JSON. A value to test",
        " * for, so that a bad request is an ordinary answer and never an exception.",
        " */",
        `export const MALFORMED = Symbol("malformed");`,
        "",
        "/**",
        " * The most bytes a body may be (100 kB), and what a binding passes in place of",
        " * one that is more. A handler does not read a body itself and cannot count",
        " * it, so the binding that reads it does, and stops reading there. The number",
        " * is declared here, beside the answer, so that whatever binds these handlers",
        " * refuses at the same size and is answered in the same words.",
        " */",
        `export const MAX_BODY_BYTES = ${MAX_BODY_BYTES};`,
        `export const TOO_LARGE = Symbol("too_large");`,
        "",
        "/**",
        " * What a binding passes in place of a body that had not been read when the",
        " * time the request was given ran out. Nothing is known of what it would have",
        " * said, and whoever sent it has been answered 408 by then, by whatever keeps",
        " * the time. The answer made here goes nowhere. It is made all the same,",
        " * because it is what goes on record: what its sender was told.",
        " */",
        `export const TIMED_OUT = Symbol("timed_out");`,
        "",
        ...jsonRequestHelpers(names, takesCsv(resource)),
        "",
        `const NOT_JSON: ${names.answerType} = { status: 400, body: { error: "malformed" } };`,
        `const OVER_LIMIT: ${names.answerType} = { status: 413, body: { error: "too_large" } };`,
        `const OUT_OF_TIME: ${names.answerType} = { status: 408, body: { error: "timed_out" } };`,
        "",
        ...(offersChoices(resource) ? optionSaid : []),
        `const invalid = (error: z.ZodError): ${names.answerType} =>`,
        "  rejected(",
        "    error.issues.map((issue) => ({",
        `      path: issue.path.map(String).join("."),`,
        `      message: ${messageOf(resource)},`,
        "    })),",
        "  );",
        "",
        ...storableCheck(names),
        ...datesCheck(resource, names),
        ...keyCheck(resource, names),
      ]
    : []),
  ...(takesCsv(resource)
    ? [...csvRequestHelpers(), "", ...csvReadHelpers(resource, names), ""]
    : []),
  ...(supports(resource, "update")
    ? [
        "const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>",
        `  typeof value === "object" && value !== null && !Array.isArray(value);`,
        "",
        ...revising(resource, names, tellsOf(resource, kept).changed),
      ]
    : []),
];

/**
 * Who is asking, as every module that declares it spells it: each guarded
 * resource's handlers, and the app. One text, so that the app's one `identify`
 * answers with what each of those routes takes.
 *
 * `issuer` is optional, and was added after the rest. Whatever reads a caller
 * as a subject and roles (a page's session, a test written once) goes on
 * reading one, and a way of identifying callers that has no issuer to name
 * goes on answering without.
 */
export const callerType: readonly string[] = [
  "/**",
  " * Who is asking: nobody the app could identify, or someone, as the name their",
  " * identity provider knows them by and the roles it says they hold.",
  " *",
  " * `issuer` is who vouched for them, where whatever identifies callers is told",
  " * whose word to take and holds them to it: the authority that issued the",
  " * certificate they were let in by, as the proxy in front names it. It goes on",
  " * record with everything they change, because the same name under another",
  " * authority is not the same proof of who somebody is.",
  " */",
  `export type ${CALLER_TYPE} =`,
  `  | Readonly<{ kind: "anonymous" }>`,
  `  | Readonly<{ kind: "identified"; subject: string; roles: readonly string[]; issuer?: string }>;`,
  "",
];

/**
 * The two types a guarded resource's handlers are written in terms of. They
 * are declared here, in each guarded resource's handlers module, and not in a
 * module the resources share: a resource's folder is whole on its own, and
 * can be lifted into another project as it is. Every one of them declares the
 * same two shapes, so the app's one `identify` fits them all.
 */
const callerTypes: readonly string[] = [
  ...callerType,
  "/**",
  " * Finds out who sent a request. It is handed a way to read a header by name,",
  " * which is all of a request it gets and all any web framework has to offer it.",
  " *",
  " * It resolves `anonymous` for a request with no proof of who sent it, and for",
  " * one whose proof does not hold: expired, signed by somebody else, meant for",
  " * another API. It rejects only when it could not find out (the keys a token is",
  " * checked against could not be fetched, say). That is the server's failure and",
  " * not the caller's, and must not be answered as if they had been refused.",
  " */",
  `export type ${IDENTIFY_TYPE} = (header: (name: string) => string | undefined) => Promise<${CALLER_TYPE}>;`,
  "",
];

/**
 * A grant as the generated table spells it: one of the two words, or the
 * roles. No grant at all is spelled as no roles, which nobody holds. It does
 * not happen (`emitServerKit` states every operation before this is reached),
 * and if it ever does the operation it happens to is shut and not open.
 */
const grantText = (grant: Guard["access"][Operation]): string =>
  grant === undefined
    ? "[]"
    : grant.kind === "anyone"
      ? `"anyone"`
      : grant.kind === "signed-in"
        ? `"signed-in"`
        : `[${grant.roles.map((role) => tsString(role)).join(", ")}]`;

/**
 * What the handlers ask a caller by: the table of who may do what, the two
 * refusals, and the one function that decides between them.
 *
 * The table is emitted as data and read by name (`MAY.create`), not folded
 * into each handler as a condition. Whoever reviews a generated service for
 * who can reach what reads one table per resource, and it is the same table
 * the config file holds.
 */
const guarding = (
  resource: Resource,
  names: ServerNames,
  guard: Guard,
  kept: Kept | undefined,
): readonly string[] => [
  "/**",
  ` * Who may do each thing to ${article(nounOf(resource))} ${nounOf(resource)}, as formation.config.json says: \`"anyone"\`,`,
  ` * \`"signed-in"\` for whoever the app could identify, or the roles any one of`,
  " * which is enough. It is generated from that file, so a rule is changed there",
  " * and not here.",
  " */",
  "const MAY = {",
  ...resource.operations.map(
    (operation) => `${keyText(operation)}: ${grantText(guard.access[operation])},`,
  ),
  "} as const;",
  "",
  `const UNAUTHENTICATED: ${names.answerType} = {`,
  "  status: 401,",
  `  body: { error: "unauthenticated" },`,
  `  challenge: ${tsString(guard.challenge)},`,
  "};",
  ...(answersForbidden(guard, kept)
    ? [`const FORBIDDEN: ${names.answerType} = { status: 403, body: { error: "forbidden" } };`]
    : []),
  "",
  "/**",
  " * What a caller is refused with, or `undefined` when they may go on. Someone",
  " * the app could not identify is told to come back identified (401), whatever",
  ...(forbids(guard)
    ? [
        " * roles the operation asks for: which roles those are is not theirs to learn.",
        " * Someone it could, who holds none of them, is told they may not (403).",
      ]
    : [" * else is true of the request."]),
  " */",
  "const refusal = (",
  `  caller: ${CALLER_TYPE},`,
  forbids(guard)
    ? `  grant: "anyone" | "signed-in" | readonly string[],`
    : `  grant: "anyone" | "signed-in",`,
  `): ${names.answerType} | undefined =>`,
  ...(forbids(guard)
    ? [
        `grant === "anyone"`,
        "? undefined",
        `: caller.kind === "anonymous"`,
        "? UNAUTHENTICATED",
        `: grant === "signed-in" || grant.some((role) => caller.roles.includes(role))`,
        "? undefined",
        ": FORBIDDEN;",
      ]
    : [`grant === "anyone" || caller.kind === "identified" ? undefined : UNAUTHENTICATED;`]),
  "",
];

/**
 * What a handler that is put on record is called, and so what an entry says
 * was tried or asked for.
 */
type Attempt = "list" | "read" | "create" | "update" | "revise" | "remove";

/**
 * What each operation is called in the handlers, and so in an entry. An
 * update is two: a replace and a revise are different things to have done to
 * a record, and whoever reads the entries is told which.
 */
const ATTEMPTS: Readonly<Record<Operation, readonly Attempt[]>> = {
  list: ["list"],
  read: ["read"],
  create: ["create"],
  update: ["update", "revise"],
  delete: ["remove"],
};

/**
 * What the resource's handlers can be asked to do that is put on record, in
 * order: what changes a record, and what only reads one where the project
 * asked for that as well (`Audited`). Left out, it is the writes alone, which
 * is what every module written before there was a choice holds.
 */
const attempts = (resource: Resource, audited: Audited = DEFAULT_AUDITED): readonly Attempt[] =>
  resource.operations
    .filter((operation) => audited === "reads-and-writes" || !isRead(operation))
    .flatMap((operation) => ATTEMPTS[operation]);

/**
 * Whether anything the resource does changes a record. In a project that
 * keeps a record of its writes alone, one that does not has nothing to put on
 * record, and its handlers take nowhere to put it.
 */
export const writes = (resource: Resource): boolean => attempts(resource).length > 0;

/**
 * Whether anything the resource does is put on record, and so whether its
 * handlers and its routes take somewhere to put it: a write, or a read in a
 * project that keeps those too. Every binding asks this and nothing else, so
 * that the routes of all three take an `audit` for the same resources.
 */
export const putsOnRecord = (resource: Resource, audited?: Audited): boolean =>
  attempts(resource, audited).length > 0;

/** Whether a project's record holds what was only read, beside what was changed. */
const keepsReads = (audited: Audited | undefined): boolean => audited === "reads-and-writes";

/**
 * Whether one operation is put on record: any that changes a record, and one
 * that only reads where the project keeps those too. It is what decides
 * whether the operation's handlers take how the request arrived, so every
 * binding asks this of each route it writes and hands one over for exactly
 * the handlers that take one. A route written without would not compile, and
 * neither would one written with one too many.
 */
export const onRecord = (operation: Operation, audited?: Audited): boolean =>
  keepsReads(audited) || !isRead(operation);

/**
 * Whether an entry can say how many records a list handed over: the resource
 * has a list, and the project keeps its reads. Nowhere else is a list put on
 * record at all.
 */
const countsListed = (resource: Resource, audited: Audited | undefined): boolean =>
  keepsReads(audited) && supports(resource, "list");

/**
 * The name of what makes the entry of a request whose sender could not be
 * found out, in a guarded resource's handlers module. One name in every
 * module, as `sendsCsv` has: every binding's routes import it.
 */
export const UNIDENTIFIED = "unidentified";

/** The caller as a handler's first argument, with its comma: see `askedFor`. */
export type CallerArgument = (operation: Operation, attempt: string, one?: string) => string;

/**
 * How a binding's route writes the caller it hands a handler first, for each
 * route it has: nothing where the resource does not ask who is calling,
 * `caller` where it does and the operation is not put on record, and `asked`
 * (`askedLines`) where it is, which is told what was tried and of which
 * record so that it can say so should the caller not be found out.
 *
 * `request` is what the binding's `caller` takes and `both` what its
 * `arrival` does, as each is written in a route. Here and not in each
 * binding, so that all three ask the same thing of the same routes.
 */
export const askedFor =
  (
    guarded: boolean,
    audited: Audited | undefined,
    said: Readonly<{ request: string; both: string }>,
  ): CallerArgument =>
  (operation, attempt, one) =>
    !guarded
      ? ""
      : onRecord(operation, audited)
        ? `await asked(${[said.both, tsString(attempt), ...(one === undefined ? [] : [one])].join(", ")}), `
        : `await caller(${said.request}), `;

/**
 * `asked`, as a binding's routes declare it beside `caller`: who sent a
 * request that is put on record, and the entry of one whose sender could not
 * be found out.
 *
 * Without it such a request was answered by the framework alone. `identify`
 * rejected before any handler was asked, so nothing was put on record and
 * the answer named no request: with the provider's keys out of reach, every
 * attempt to change a record went by unrecorded, which is when somebody most
 * wants to know what was tried.
 *
 * `parameters` is what the binding's `arrival` takes, as it declares them,
 * and `request` and `both` what `caller` and `arrival` are called with.
 */
export const askedLines = (
  said: Readonly<{ parameters: string; request: string; both: string }>,
): readonly string[] => [
  "// Who sent a request that is put on record. Where that could not be found out",
  "// (the keys a token is checked against could not be fetched, say), the request",
  "// goes on record before the failure goes on its way: as the 500 it is answered",
  "// with, by nobody named, under the id the answer carries. A route asks this",
  "// before it asks how the request arrived, so a request that fails here is",
  "// given its id here, and any other where it is handed on: one id either way.",
  `const asked = (${said.parameters}, operation: ${AUDIT_ENTRY_TYPE}["operation"], key?: string) =>`,
  `caller(${said.request}).catch(async (failure: unknown) => {`,
  `const arrived = arrival(${said.both});`,
  "",
  `await audit?.(${UNIDENTIFIED}(operation, key, arrived));`,
  "",
  "throw failure;",
  "});",
];

/**
 * What a binding's routes module says of the `audit` it takes, in the comment
 * over its factory. Here, and not in each binding, so that every framework's
 * routes say the same thing of it. Nothing for a resource with nothing to put
 * on record.
 */
export const auditNote = (
  resource: Resource,
  guarded: boolean,
  audited?: Audited,
): readonly string[] =>
  !putsOnRecord(resource, audited)
    ? []
    : keepsReads(audited)
      ? [
          " *",
          " * `audit` is where every request is put on record, one that only reads as",
          " * much as one that changes a record: what was asked for,",
          guarded
            ? " * by whom, of which record, and what it was answered with. Left out,"
            : " * of which record, and what it was answered with. Left out,",
          " * nothing is, which is for a test and not for a server.",
        ]
      : [
          " *",
          " * `audit` is where every attempt to change a record is put on record: what was",
          guarded
            ? " * tried, by whom, on which record, and what it was answered with. Left out,"
            : " * tried, on which record, and what it was answered with. Left out,",
          " * nothing is, which is for a test and not for a server.",
        ];

/**
 * The two types a resource's requests are put on record through. Declared in
 * the resource's own handlers module for the reason the caller's are: the
 * folder is whole on its own.
 *
 * Reads are in them only where the project asked (`"audit":
 * "reads-and-writes"`). An entry per read is most of what is then kept, and
 * every entry names who asked, so how much to keep and who may read it are
 * the project's to weigh. Where it did not ask, the types are the ones a
 * resource has always declared, to the character.
 */
const auditTypes = (
  resource: Resource,
  guarded: boolean,
  audited: Audited | undefined,
): readonly string[] => [
  ...arrivedType,
  "/**",
  ...(keepsReads(audited)
    ? [
        ` * What is put on record of one request about ${article(nounOf(resource))} ${nounOf(resource)}: what was asked for,`,
        guarded
          ? " * by whom, of which record, and what it was answered with. Every request has"
          : " * of which record, and what it was answered with. Every request has",
        " * one: one that only reads as much as one that changes something, and those",
        " * that were refused as much as those that were answered.",
      ]
    : [
        ` * What is put on record of one attempt to change ${article(nounOf(resource))} ${nounOf(resource)}: what was tried,`,
        guarded
          ? " * by whom, on which record, and what it was answered with. Every attempt has"
          : " * on which record, and what it was answered with. Every attempt has",
        " * one, those that were refused as much as those that changed something.",
      ]),
  " *",
  " * It holds nothing of what a record holds. Entries are kept longer than the",
  " * records they are about and read by more people, so what was written is",
  " * looked up in the record, by the key the entry gives.",
  " *",
  ` * And it says how the request arrived (\`${ARRIVED_TYPE}\`): the id this service gave it,`,
  " * the address it came from, and what its headers said of either. Those are",
  " * addresses, which are personal data where the people are: who may read the",
  " * entries is to be decided with that in mind.",
  " */",
  // The parts and how each is typed are the app's too (`auditEntryType`):
  // what is said here is what this resource's own entry holds of them.
  ...auditEntryType({
    resource: ["  /** Which resource, by the name its routes are served under. */"],
    operation: { doc: [], attempts: attempts(resource, audited) },
    key: [
      "  /**",
      ...(keepsReads(audited)
        ? [
            "   * Which record: as the address named it, or as a create made it. Absent for",
            "   * a list, which names none, and for a create that made none.",
          ]
        : [
            "   * Which record: as the address named it, or as a create made it. Absent for",
            "   * a create that made none.",
          ]),
      "   */",
    ],
    caller: guarded
      ? {
          // Optional for the one entry that has none: the request whose
          // sender could not be found out (`unidentified`). Written as
          // `anonymous` it would say that somebody with no proof was let as
          // far as a failure, which is another thing and did not happen.
          doc: [
            "  /**",
            keepsReads(audited)
              ? "   * Who asked, as the app identified them. Absent where it could not find out"
              : "   * Who tried, as the app identified them. Absent where it could not find out",
            `   * (\`${IDENTIFY_TYPE}\` rejected), which is this service's failure: the request is`,
            "   * answered 500, and is on record by nobody named.",
            "   */",
          ],
          optional: true,
        }
      : undefined,
    status: [
      "  /**",
      ...(keepsReads(audited)
        ? [
            "   * What it was answered with. Something was changed for the 200, 201 and 204",
            "   * of an operation that changes a record, and for nothing else.",
          ]
        : [
            "   * What the attempt was answered with. Something was changed for 200, 201 and",
            "   * 204, and for nothing else.",
          ]),
      "   */",
    ],
    returned: countsListed(resource, audited)
      ? [
          "  /**",
          "   * How many records were handed over: the length of the page a list was",
          "   * answered with. There for a list that was answered with one (200), and",
          "   * for nothing else. Which records, and what they hold, is not said.",
          "   */",
        ]
      : undefined,
    created: attempts(resource, audited).includes("create")
      ? [
          "  /**",
          "   * How many records a file of them stored: there for a create from a file",
          "   * that stored them (201), and for nothing else. Which records, and what",
          "   * they hold, is not said.",
          "   */",
        ]
      : undefined,
  }),
  "",
  "/**",
  " * Where entries go, which is the app's to say. It is waited for before the",
  " * request is answered, so an attempt is on record by the time whoever made it",
  " * hears what came of it. Should it fail, the request is answered as failed,",
  " * although what it changed stays changed: an entry that must never be lost",
  " * has to be written with the change itself, by the repository, and not after.",
  " */",
  `export type ${AUDIT_TYPE} = (entry: ${AUDIT_ENTRY_TYPE}) => void | Promise<void>;`,
  "",
];

/**
 * The handlers again, each one that is put on record putting itself there
 * before it answers: every write, and every read where the project keeps
 * those. Around the handlers and not inside them: what an operation means is
 * then the same text whether or not anything is listening, and what is put on
 * record is read off the answer, so it cannot say anything the answer did
 * not. A read that was refused for who asked is on record by the same lines
 * a refused write is, with nothing written for it apart.
 */
const auditing = (
  resource: Resource,
  names: ServerNames,
  guarded: boolean,
  audited: Audited | undefined,
  kept: Kept | undefined,
): readonly string[] => {
  const who = guarded ? ["caller"] : [];
  const counts = countsListed(resource, audited);
  const wakes = tellsOf(resource, kept);
  // Whether a file of records taken in is put on record: as a create is.
  const imports = attempts(resource, audited).includes("create") && takesCsv(resource);
  // Each takes how the request arrived last, and hands it on with the rest:
  // the handler it wraps is typed to take one too, and lets it pass.
  const one = (attempt: string, key: string, own: readonly string[]): string =>
    `${attempt}: (${[...who, ...own, "arrived"].join(", ")}) => recorded(${[
      tsString(attempt),
      ...who,
      key,
      "arrived",
      `handlers.${attempt}(${[...who, ...own, "arrived"].join(", ")})`,
    ].join(", ")}),`;
  // No `default`, as a table: a new thing to put on record has to say here
  // which record it names.
  const wrapped: Readonly<Record<Attempt, string>> = {
    // A list names no record. How many it handed over is read off its answer,
    // in `recorded`. Which they were is not said, nor what was asked of the
    // list: an entry holds nothing of what the records hold, and a filter's
    // value is a record's value.
    list: one("list", "undefined", ["url", "accept"]),
    read: one("read", "raw", ["raw"]),
    // A create names no record: the one it made is read off its answer below.
    create: one("create", "undefined", ["sent"]),
    update: one("update", "raw", ["raw", "sent", "ifMatch"]),
    revise: one("revise", "raw", ["raw", "sent", "ifMatch"]),
    remove: one("remove", "raw", ["raw", "ifMatch"]),
  };

  return [
    "/**",
    ...(keepsReads(audited)
      ? [
          " * The handlers. With `audit`, every request is put on record through it before",
          " * it is answered, one that only reads as much as one that changes a record.",
          " * Without, nothing is: that is for a test of what an operation answers, and",
          " * not for a server.",
        ]
      : [
          " * The handlers. With `audit`, every attempt to change a record is put on record",
          " * through it before it is answered. Without, nothing is: that is for a test of",
          " * what an operation answers, and not for a server.",
        ]),
    " */",
    `export const ${names.handlersFactory} = (repository: ${names.repositoryType}, audit?: ${AUDIT_TYPE}${follows(resource) ? `, following: ${FOLLOWING_TYPE} = {}` : ""}): ${names.handlersType} => {`,
    ...(follows(resource)
      ? [
          ...(tells(resource, kept)
            ? [
                "// The connections that hear of a record this process stored: each adds itself when",
                "// it is opened and takes itself out when it ends. Nothing is handed to them.",
                ...(wakes.made ? ["const hearers = new Set<() => void>();"] : []),
                ...(wakes.changed
                  ? [
                      ...(wakes.made
                        ? [
                            "// And those that hear of one that was changed: the ones that asked to be told.",
                          ]
                        : []),
                      "const changeHearers = new Set<() => void>();",
                    ]
                  : []),
              ]
            : []),
          "const handlers = {",
          `...answering(${[
            "repository",
            ...(wakes.made ? ["() => hearers.forEach((hear) => hear())"] : []),
            ...(wakes.changed ? ["() => changeHearers.forEach((hear) => hear())"] : []),
          ].join(", ")}),`,
          `follow: followed(${[
            "repository",
            ...(keepsReads(audited) ? ["audit"] : []),
            "following",
            ...(wakes.made ? ["hearers"] : []),
            ...(wakes.changed ? ["changeHearers"] : []),
          ].join(", ")}),`,
          "};",
        ]
      : ["const handlers = answering(repository);"]),
    "",
    "// Nowhere to put anything on record: the handlers as they are.",
    "if (audit === undefined) return handlers;",
    "",
    "/**",
    // Said of what is put on record here: in a project that keeps reads that
    // is every request, and "an attempt" would read as the changes alone.
    ...(keepsReads(audited)
      ? [
          " * Puts a request on record, one that only reads as much as an attempt to",
          " * change a record, and then answers it as it was going to be answered.",
          " * What is on record is read off the answer, so it cannot say anything the",
          " * answer did not.",
        ]
      : [
          " * Puts an attempt on record, and then answers it as it was going to be",
          " * answered. What is on record is read off the answer, so it cannot say",
          " * anything the answer did not.",
        ]),
    " */",
    "const recorded = async (",
    `operation: ${AUDIT_ENTRY_TYPE}["operation"],`,
    ...(guarded ? [`caller: ${CALLER_TYPE},`] : []),
    "key: string | undefined,",
    `arrived: ${ARRIVED_TYPE},`,
    `attempt: Promise<${names.answerType}>,`,
    `): Promise<${names.answerType}> => {`,
    // One function and one order, so that the entry of a request that failed
    // and of one that was answered are the same entry but for what they say,
    // and so that it is the order the Rust output writes: a line is then the
    // same line whichever service wrote it.
    // An entry may leave its caller out, for the one that has none
    // (`unidentified`). Not one made here: its type says so, and a guarded
    // resource's request put on record with nobody named does not compile.
    "// An entry, with its parts in the one order every entry has them in: what",
    guarded
      ? "// was asked for, of which record, by whom, what it was answered with, and"
      : "// was asked for, of which record, what it was answered with, and",
    "// how the request arrived.",
    `const entry = (${["which: string | undefined", "status: number", ...(counts ? ["returned?: number"] : []), ...(imports ? ["created?: number"] : [])].join(", ")}): ${AUDIT_ENTRY_TYPE}${guarded ? ` & Readonly<{ caller: ${CALLER_TYPE} }>` : ""} => ({`,
    `resource: ${tsString(resource.slug)},`,
    "operation,",
    "...(which === undefined ? {} : { key: which }),",
    ...(guarded ? ["caller,"] : []),
    "status,",
    ...(counts ? ["...(returned === undefined ? {} : { returned }),"] : []),
    ...(imports ? ["...(created === undefined ? {} : { created }),"] : []),
    "...arrived,",
    "});",
    ...(keepsReads(audited)
      ? [
          "// A request that failed here, and not for anything that was sent, is on",
          "// record too, as the 500 it is answered with. Whether one that was to",
          "// change a record did before it failed is then somebody's to find out,",
          "// and they know to look.",
        ]
      : [
          "// An attempt that failed here, and not for anything that was sent, is on",
          "// record too, as the 500 it is answered with. Whether it changed anything",
          "// before it failed is then somebody's to find out, and they know to look.",
        ]),
    "const answer = await attempt.catch(async (failure: unknown) => {",
    "await audit(entry(key, 500));",
    "",
    "throw failure;",
    "});",
    "",
    "await audit(",
    "entry(",
    ...(supports(resource, "create")
      ? [
          "// A create is told its record's key by nobody: it is the one the record got.",
          "// A file of records taken in has no one key, and names none.",
          `"location" in answer ? decodeURIComponent(answer.location) : key,`,
        ]
      : ["key,"]),
    "answer.status,",
    ...(counts
      ? [
          "// How many records a list handed over: the rows of its file where it was",
          "// asked for as CSV, and otherwise the items of its page. A list's 200 is",
          "// one of those two and nothing else: no handler above answers one with",
          "// anything but. The answer's type cannot say so, a 200 being what a record",
          "// is answered with too, so it is said here.",
          `operation === "list" && answer.status === 200 ? ("csv" in answer ? answer.rows : (answer.body as ${names.pageType}).items.length) : undefined,`,
        ]
      : []),
    ...(imports
      ? [
          "// How many records a file taken in stored: an import's 201, which has no",
          "// location, and nothing else.",
          `answer.status === 201 && !("location" in answer) ? answer.body.created : undefined,`,
        ]
      : []),
    "),",
    ");",
    "",
    "return answer;",
    "};",
    "",
    "return {",
    "...handlers,",
    ...attempts(resource, audited).map((attempt) => wrapped[attempt]),
    // A file of records is one entry, of a create: no operation of its own,
    // since what it does to the records is what a create does, many times.
    ...(imports
      ? [
          `createFromCsv: (${[...who, "sent", "arrived"].join(", ")}) => recorded(${[
            tsString("create"),
            ...who,
            "undefined",
            "arrived",
            `handlers.createFromCsv(${[...who, "sent", "arrived"].join(", ")})`,
          ].join(", ")}),`,
        ]
      : []),
    "};",
    "};",
  ];
};

/**
 * The entry of a request whose sender could not be found out, for a resource
 * that asks who is calling. A function of its own and exported, because no
 * handler is asked such a request: a handler is handed a caller, and there
 * is none. The binding makes the entry and puts it on record itself
 * (`askedLines`). Made here all the same, beside `recorded`, so that its
 * parts are in the order every other entry has them in.
 */
const unidentified = (resource: Resource, audited: Audited | undefined): readonly string[] => [
  "/**",
  keepsReads(audited)
    ? " * What goes on record of a request whose sender could not be found out"
    : " * What goes on record of an attempt whose sender could not be found out",
  ` * (\`${IDENTIFY_TYPE}\` rejected): what was asked for, of which record, and the 500 it is`,
  " * answered with, by nobody named. Not by `anonymous`, which is a caller with",
  " * no proof of who they are, and is refused as one: this caller may have had",
  " * every right, and nobody found out.",
  " *",
  " * No handler is asked such a request, there being no caller to hand it. So",
  " * whatever binds the handlers to a web framework puts this on record itself,",
  " * before it lets the failure go on its way.",
  " */",
  `export const ${UNIDENTIFIED} = (operation: ${AUDIT_ENTRY_TYPE}["operation"], key: string | undefined, arrived: ${ARRIVED_TYPE}): ${AUDIT_ENTRY_TYPE} => ({`,
  `resource: ${tsString(resource.slug)},`,
  "operation,",
  "...(key === undefined ? {} : { key }),",
  "status: 500,",
  "...arrived,",
  "});",
];

/**
 * What a binding asks of a request before it reads its body as JSON, exported
 * from the handlers module so that every binding asks the same thing, and what
 * it passes in place of a body it did not read.
 *
 * A body is JSON where the request says so, and is read as nothing else. It
 * used to be read as JSON whatever it was called. A page on any site can have
 * a browser send a body of its choosing to an address it knows, with whatever
 * the browser holds for that address (a certificate, a cookie), as long as
 * the body goes under one of three types: `text/plain`,
 * `application/x-www-form-urlencoded` and `multipart/form-data`. Text that
 * reads as JSON is easily sent as the first. Any other type has the browser
 * ask the server first (a preflight), which nothing generated here answers. So
 * a route that reads only what is called `application/json` cannot be written
 * to by a page of another site. It is one of two things that each refuse such
 * a write: the other is where a browser's request arrives, in a project
 * (`src/cross-site.ts`).
 *
 * Only `application/json` itself, with whatever parameters (a `charset`).
 * Not a type that ends in `+json`: every one of those is some other format's
 * name for itself (`application/merge-patch+json` says how a body is applied,
 * and a PATCH here does not apply one that way), and the generated client
 * sends the one type.
 *
 * `both` is whether a create also takes a file of records, which the
 * sentence of the refusal then names too.
 */
const jsonRequestHelpers = (names: ServerNames, both: boolean): readonly string[] => [
  ...sendsJsonLines,
  "",
  "/**",
  " * What a binding passes in place of a body it did not read, because the request",
  " * did not say it was JSON (`sendsJson`). It asks before it reads, so nothing of",
  " * such a body is parsed, counted or held.",
  " */",
  `export const UNSUPPORTED = Symbol("${UNSUPPORTED_ERROR}");`,
  "",
  `const NOT_SAID_JSON: ${names.answerType} = {`,
  "status: 415,",
  "body: {",
  `error: "${UNSUPPORTED_ERROR}",`,
  `message: ${JSON.stringify(unsupportedMessage(both))},`,
  "},",
  "};",
];

/**
 * `sendsJson`, as a module that reads a body as JSON declares it. Apart from
 * the rest of what a resource's handlers say of a body, because the module
 * that answers GraphQL asks the same question of its one request and is no
 * resource's: it is written these lines and not a second way of asking.
 */
export const sendsJsonLines: readonly string[] = [
  "/**",
  " * Whether a request's `Content-Type` says its body is JSON: whether its type is",
  " * `application/json`, in any case and whatever parameters follow it. A body is",
  " * read as JSON under that and under nothing else: not under no type at all, not",
  " * under one that ends in `+json`, and not under the three a browser will send",
  " * for a page of another site without asking the server first (`text/plain`,",
  " * `application/x-www-form-urlencoded`, `multipart/form-data`). That is what",
  " * this is for: a page of another site cannot have somebody's browser write",
  " * here with what the browser holds for this address.",
  " *",
  " * A header that holds anything but printable ASCII, spaces and tabs is read as",
  " * none, as an `Accept` is: the Rust output cannot read such a header as text.",
  " */",
  "export const sendsJson = (contentType: string | undefined): boolean =>",
  "contentType !== undefined &&",
  String.raw`/^[\t\x20-\x7e]*$/.test(contentType) &&`,
  // One pattern from the start of the type, for the reason `matches` asks for its
  // `*` so: taking the blanks off an end first took time that grew as the square
  // of a run of them.
  String.raw`/^[ \t]*${JSON_MEDIA_TYPE.replace("/", "\\/")}[ \t]*$/i.test(contentType.split(";")[0] ?? "");`,
];

/** Binds `id` from the text in the URL, answering 404 first when it cannot be a key. */
const readKey: readonly string[] = [
  "const id = keyOf(raw);",
  "",
  "if (id === undefined) return NOT_FOUND;",
  "",
];

/**
 * Reads the body, and answers one the binding could not hand over, from the
 * marker it passed instead. What the request called its body is asked about
 * first: one that did not say it was JSON was not read at all. Then the time,
 * and then the size: a binding that stopped reading, at the moment or at the
 * limit, has no way to know whether the rest would have been JSON.
 *
 * It is read here and no sooner. A handler is handed a way of reading the
 * body (`sent`) and not the body, and every line emitted ahead of this one
 * answers without it: who is calling, and whether the key could be one. So a
 * caller who may not do a thing is told so with what they sent left unread,
 * whatever its size and whatever it holds.
 */
const readBody: readonly string[] = [
  "const body = await sent();",
  "",
  // First: of such a body nothing was read, so nothing else is known of it.
  "if (body === UNSUPPORTED) return NOT_SAID_JSON;",
  "if (body === TIMED_OUT) return OUT_OF_TIME;",
  "if (body === TOO_LARGE) return OVER_LIMIT;",
  "if (body === MALFORMED) return NOT_JSON;",
  "",
];

/**
 * Refuses a validated body storage could not hold, in the order a person
 * would want to read the issues: the key first, when this operation checks
 * one, then the body's values. It runs after validation, because it reads
 * what the validator returned, and before the repository, because nothing
 * here may be found out once a record is stored.
 */
const refuse = (
  resource: Resource,
  withKey: boolean,
  more: readonly string[] = [],
): readonly string[] => [
  `const refused = ${storageChecks(resource, withKey, more)};`,
  "",
  "if (refused.length > 0) return rejected(refused);",
  "",
];

/**
 * The checks `refuse` makes, as one expression: the issues they find. `more`
 * is what a create asks besides, of the input it is about to hand over.
 */
const storageChecks = (
  resource: Resource,
  withKey: boolean,
  more: readonly string[] = [],
): string => {
  const checks = [
    ...(withKey && checksKey(resource)
      ? [`unaddressable(${access("parsed.data", resource.key.name)})`]
      : []),
    "unstorable(parsed.data)",
    ...(storedDates(resource).length > 0 ? ["undatable(parsed.data)"] : []),
    ...more,
  ];

  return checks.length === 1
    ? (checks[0] ?? "")
    : `[${checks.map((check) => `...${check}`).join(", ")}]`;
};

/**
 * The parameters of a handler: its own, and in front of them the caller, where
 * the resource asks who that is. In front, and for every operation alike, so
 * that a binding finds the caller once and the same way for each route. An
 * operation open to anyone takes a caller too, and lets any through.
 */
const parameters = (guarded: boolean, own: readonly string[]): string =>
  [...(guarded ? [`caller: ${CALLER_TYPE}`] : []), ...own].join(", ");

/**
 * How a handler takes a body: as a way of reading it, and not as what was
 * read. See `readBody` for when it is called.
 */
const SENT = "() => Promise<unknown>";

/**
 * How a handler takes a file of records: as a way of reading its bytes, which
 * resolves them, or what a binding passes in place of a file it could not
 * hand over whole (`MALFORMED` is one that stopped arriving part way). Bytes
 * and not text: a file that is not UTF-8 is refused on the row it stops being
 * text on, which text decoded for it cannot say.
 */
const SENT_CSV =
  "() => Promise<Uint8Array | typeof TOO_LARGE | typeof TIMED_OUT | typeof MALFORMED>";

/**
 * How a handler that writes over a record takes what the request's `If-Match`
 * header held: as the text, or nothing where none was sent. After the
 * handler's own parts and before how the request arrived, which stays last.
 * It is not optional: a binding that forgot it would write over whatever is
 * there, and nothing would say so.
 */
const IF_MATCH = "ifMatch: string | undefined";

/**
 * `recorded` is whether an operation is put on record (`onRecord`): its
 * handlers then take how the request arrived, after everything else. Last,
 * and only where there is an entry to write it into: a handler written by
 * hand against the signature before this gains one parameter at its end and
 * is otherwise as it was, and one that is not put on record does not change.
 */
const signatures = (
  names: ServerNames,
  guarded: boolean,
  recorded: (operation: Operation) => boolean,
  files: boolean,
): Readonly<Record<Operation, string>> => {
  const one = (operation: Operation, name: string, own: readonly string[]): string =>
    `${name}: (${parameters(guarded, [...own, ...(recorded(operation) ? [`arrived: ${ARRIVED_TYPE}`] : [])])}) => Promise<${names.answerType}>;`;

  return {
    list: one("list", "list", ["url: string", "accept: string | undefined"]),
    read: one("read", "read", ["id: string"]),
    create: [
      one("create", "create", [`sent: ${SENT}`]),
      ...(files ? [one("create", "createFromCsv", [`sent: ${SENT_CSV}`])] : []),
    ].join("\n"),
    update: [
      one("update", "update", ["id: string", `sent: ${SENT}`, IF_MATCH]),
      one("update", "revise", ["id: string", `sent: ${SENT}`, IF_MATCH]),
    ].join("\n"),
    delete: one("delete", "remove", ["id: string", IF_MATCH]),
  };
};

/** The names a handler binds its arguments to: the caller first, where it takes one. */
const taking = (guarded: boolean, own: readonly string[]): string =>
  [...(guarded ? ["caller"] : []), ...own].join(", ");

/**
 * Asks whether the caller may, before anything else is looked at: see the top
 * of this file for why it is first.
 */
const mayOrRefuse = (guarded: boolean, operation: Operation): readonly string[] =>
  guarded
    ? [
        `const denied = refusal(caller, ${access("MAY", operation)});`,
        "",
        "if (denied !== undefined) return denied;",
        "",
      ]
    : [];

// ---- Whose a record is --------------------------------------------------------
//
// What the handlers do about the rules a project's config states under
// `records` (`Kept`). Most of it is not here: a record its caller is not given
// is one the repository does not find, and the handlers answer that as they
// answer any record there is not, with the constant they always used. What is
// here is what only a handler can do. It knows who is calling, so it hands
// the repository their name. It answers, so it says 403 to a caller who sees
// a record that is not theirs to change. And it reads the body, so it is what
// keeps a write from leaving a record its own writer could not read.

/**
 * Whether a create puts its caller in a list: the one the `read` rule names,
 * where it names a list. A record is always for whoever made it.
 */
const joins = (resource: Resource, kept: Kept | undefined): boolean =>
  supports(resource, "create") && kept?.read?.kind === "list-field";

/** The most items the list a `read` rule names may hold, where its schema says. */
const mostNamed = (resource: Resource, kept: Kept | undefined): number | undefined => {
  const shape =
    kept?.read?.kind === "list-field"
      ? resource.fields.find((field) => fieldName(field) === kept.read?.field)?.shape
      : undefined;

  return shape?.kind === "array" ? shape.max?.value : undefined;
};

/** What a write is told that would take its writer out of the list that says who may read it. */
const STAYS = "Has to go on naming whoever writes it";

/** What a write is told that would point a record somewhere else, where that says who may read it. */
const FIXED = "Cannot be changed: it says who this record is for";

/**
 * Binds `subject` from the caller, answering 403 first where they have no
 * name a record could be theirs under. After `mayOrRefuse` and before the key
 * and the body are looked at, so no repository is asked anything as a caller
 * it could not tell from another.
 */
const asSomebody = (named: boolean): readonly string[] =>
  named
    ? ["const subject = subjectOf(caller);", "", "if (subject === undefined) return FORBIDDEN;", ""]
    : [];

/** `subject, ` before a repository method's own arguments, where it is asked as somebody. */
const who = (asked: boolean): string => (asked ? "subject, " : "");

/**
 * The lines of a `change` or a `parting` that ask whether the record is the
 * caller's to change, first: before its version, and before anything a body
 * holds is said to be wrong.
 */
const theirs = (scope: Kept["update"], asked: string): readonly string[] =>
  scope === undefined
    ? []
    : [
        "// Seen, and not theirs to change. Asked first: of the record as it is held,",
        "// and before anything else is said about the request.",
        `if (!${asked}(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };`,
        "",
      ];

/** A key as it is compared: a uuid's letters have no case. */
const foldedKey = (uuid: boolean, value: string): string =>
  uuid ? `${value}.toLowerCase()` : value;

/**
 * The lines of a `change` that keep a write from leaving a record its writer
 * could not read, once `parsed.data` is what would be written.
 *
 * A record that is for the callers a list names has to go on naming whoever
 * writes it. One that is seen through the record it points at has to go on
 * pointing there: moved, it would be for whoever is given the other one, and
 * a write could hand a record to anybody or take one from everybody. One that
 * is its maker's needs nothing here, because no body can write that field.
 */
const staying = (kept: Kept | undefined): readonly string[] => {
  const scope = kept?.read;
  const refused = (field: string, message: string): string =>
    `return { kind: "refuse", refusal: rejected([{ path: ${tsString(field)}, message: ${tsString(message)} }]) };`;

  if (scope === undefined) return [];

  // No `default`: a new kind of rule has to say what a write may not do to it.
  switch (scope.kind) {
    case "caller-field":
      return [];
    case "list-field":
      return [
        "// A write leaves a record its writer can still read: nobody takes themselves",
        "// out of the list that says who it is for.",
        `if (!${access("parsed.data", scope.field)}.includes(subject))`,
        refused(scope.field, STAYS),
        "",
      ];
    case "through":
      return [
        "// Who may read this record is who may read the one it points at, so where it",
        "// points does not change: moved, it would be somebody else's.",
        `if (${foldedKey(scope.to.key.type === "uuid", access("parsed.data", scope.field))} !== ${foldedKey(scope.to.key.type === "uuid", access("current", scope.field))})`,
        refused(scope.field, FIXED),
        "",
      ];
  }
};

/**
 * What the handlers module declares for the rules: how a caller's name is
 * read, what a caller is told who sees a record that is not theirs, and whose
 * a record is to change. Each only where a rule asks for it.
 */
const keeping = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  const noun = nounOf(resource);
  const held = (field: string): string => access("record", field);
  const most = mostNamed(resource, kept);
  const list = kept?.read?.kind === "list-field" ? kept.read.field : undefined;
  // Who the caller rule for reading is asked of: `read`, or `list` for a
  // resource that can only be listed. With neither, nobody reads one at all.
  const reading = (["read", "list"] as const).find((operation) => supports(resource, operation));
  const changes = (scope: Kept["update"], name: string, verb: string): readonly string[] =>
    scope === undefined
      ? []
      : [
          "/**",
          ` * Whether ${article(noun)} ${noun} is the caller's to ${verb}, as formation.config.json says under`,
          ` * \`records\`: it is for ${ruleInWords(scope, noun)}. Asked of the record as`,
          " * it is held, by the repository, at the moment it is written over or removed.",
          " */",
          `const ${name} = (record: ${names.recordType}, subject: string): boolean =>`,
          `  ${ownHolds(scope, held, "subject")};`,
          "",
        ];

  return !forbidsByRecord(kept)
    ? []
    : [
        "/**",
        " * The name a caller is looked for by where a rule says whose a record is, or",
        " * `undefined` for a caller with no name a record could be theirs under: nobody",
        " * the app identified, and somebody whose name no storage holds as it is (it",
        " * is empty, or has U+0000 or half a surrogate pair in it, or is longer than a",
        ` * name a record can be filled with, ${CALLER_SUBJECT_MAX} characters). A database would store`,
        " * some other text in its place or refuse it, and a record would be found",
        " * under a name that is not quite its caller's. Such a caller is told they",
        " * may not (403), before a repository is asked anything.",
        " *",
        " * So is one whose name begins with U+FEFF. That is the mark of a byte order,",
        " * and a reader of text may take it for one and leave it out: the embedded",
        " * Postgres does, of a column it reads back. The table holds the name whole",
        " * and hands back the rest of it, so whose a record is to change, which is",
        " * asked of the record as it is read, would be asked of somebody else's name.",
        " *",
        " * The name is the subject alone. Two authorities that vouch for one subject",
        " * (`issuer`) are, to these rules, vouching for one caller.",
        " */",
        `const subjectOf = (caller: ${CALLER_TYPE}): string | undefined =>`,
        `  caller.kind === "identified" &&`,
        `  caller.subject !== "" &&`,
        // Asked first, and of the text's length as it is held: a name of that
        // many units is over whatever it holds, and is not spread to be counted.
        `  caller.subject.length <= ${CALLER_SUBJECT_MAX * 2} &&`,
        `  [...caller.subject].length <= ${CALLER_SUBJECT_MAX} &&`,
        "  !/^\\uFEFF|\\u0000|\\p{Cs}/u.test(caller.subject)",
        "    ? caller.subject",
        "    : undefined;",
        "",
        ...(kept?.update !== undefined || kept?.delete !== undefined
          ? [
              "/**",
              " * What a caller is answered who sees a record that is not theirs to change:",
              " * that they may not (403). A record they are not given at all is another",
              " * matter, and never gets this far: the repository does not find it.",
              ...(reading === undefined
                ? [
                    " *",
                    ` * No caller can read ${article(noun)} ${noun} here, so none is told that one is there: it is`,
                    " * answered as a record there is not.",
                  ]
                : [
                    " *",
                    ` * Unless the rules would not let them ${reading} one. Then "you may not" would say`,
                    " * that the record is there, which is more than they could have found out",
                    " * by asking for it, and they are answered as for a record there is not.",
                  ]),
              " */",
              `const notTheirs = (${reading === undefined ? "_" : ""}caller: ${CALLER_TYPE}): ${names.answerType} =>`,
              reading === undefined
                ? "  NOT_FOUND;"
                : `  refusal(caller, ${access("MAY", reading)}) === undefined ? FORBIDDEN : NOT_FOUND;`,
              "",
            ]
          : []),
        ...changes(kept?.update, "writableBy", "replace or revise"),
        ...changes(kept?.delete, "removableBy", "delete"),
        ...(kept?.delete !== undefined && supports(resource, "delete")
          ? [
              "/**",
              ` * Leave for ${article(noun)} ${noun} to go: what the repository is handed by a \`parting\` that found`,
              " * the record its caller's to delete, and hands back to say it is gone. Made",
              " * here and nowhere else, of a type nothing can be written as, so a repository",
              " * that answered `removed` had to ask first.",
              " */",
              `const MAY_GO = {} as ${names.leaveType};`,
              "",
            ]
          : []),
        ...(joins(resource, kept) && list !== undefined
          ? [
              "/**",
              ` * What a create stores: the body, with whoever is creating in ${"`"}${list}${"`"}, where`,
              ` * the body did not name them. ${capital(article(noun))} ${noun} is for the callers that list names, and`,
              " * one made by somebody it did not name would be made and then not be theirs",
              " * to read.",
              " */",
              `const withCaller = (input: ${names.inputType}, subject: string): ${names.inputType} =>`,
              `  ${access("input", list)}.includes(subject)`,
              "    ? input",
              `    : { ...input, ${keyText(list)}: [...${access("input", list)}, subject] };`,
              "",
              ...(most === undefined
                ? []
                : [
                    "/**",
                    " * What is wrong with that list once its creator is in it: more names than it",
                    " * may hold. The validator passed the body as it was sent, one shorter.",
                    " */",
                    `const overfull = (input: ${names.inputType}): readonly ${names.issueType}[] =>`,
                    `  ${access("input", list)}.length > ${most}`,
                    `    ? [{ path: ${tsString(list)}, message: ${tsString(`Holds at most ${most}, whoever creates it among them`)} }]`,
                    "    : [];",
                    "",
                  ]),
            ]
          : []),
      ];
};

/** A sentence's first letter, as a capital: generated comments are read by people. */
const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/**
 * The paragraphs of the handlers' own comment that say whose a record is, for
 * the rules this resource has and no others: whoever reviews a generated
 * service for who can reach what reads them here, beside `MAY`.
 */
const keptInWords = (resource: Resource, kept: Kept): readonly string[] => {
  const noun = nounOf(resource);
  const narrowed = (scope: Kept["update"], verb: string): readonly string[] =>
    scope === undefined
      ? []
      : [
          " *",
          ` * To ${verb} ${article(noun)} ${noun} it has to be the caller's: for ${ruleInWords(scope, noun)}.`,
          " * Anybody else who sees it is answered 403, with nothing changed, or 404",
          " * where the rules would not have let them read it.",
        ];

  return [
    " *",
    " * And it is asked whose a record is, as formation.config.json says under",
    " * `records`. A caller is looked for by their subject and by nothing else.",
    ...(kept.read === undefined
      ? []
      : [
          " *",
          ` * Not every ${noun} is every caller's: one is for ${ruleInWords(kept.read, noun)}.`,
          " * To anybody else it is a record there is not, answered in the words and with",
          " * the status any such record is: it is in no list and no total, and a read, a",
          " * write and a remove of it are a 404. Never a 403, which would say it is there.",
        ]),
    ...narrowed(kept.update, "replace or revise"),
    ...narrowed(kept.delete, "delete"),
    ...(kept.stamps.length === 0
      ? []
      : [
          " *",
          ` * ${kept.stamps.map((entry) => `\`${entry.name}\``).join(" and ")} ${kept.stamps.length === 1 ? "is" : "are"} filled with whoever created the record, by the server and from`,
          " * nothing a body holds, and no write changes it.",
        ]),
    ...(joins(resource, kept) && kept.read !== undefined
      ? [
          " *",
          ` * A create puts its caller in \`${kept.read.field}\` where the body left them out, and a`,
          " * write that would take its own writer out of it is a 422 at that field.",
        ]
      : []),
    ...(kept.read?.kind === "through"
      ? [
          " *",
          ` * A write that would point \`${kept.read.field}\` at another record is a 422 at that field.`,
        ]
      : []),
    ...(kept.seen.length === 0
      ? []
      : [
          " *",
          ` * A write that names, in ${kept.seen.map((reference) => `\`${reference.field}\``).join(" or ")}, a record its caller is not given is`,
          " * answered as one that names a record there is not: the same 422, in the",
          " * same words.",
        ]),
  ];
};

/**
 * Why a record of a file was not stored, as the issue of its row: the key a
 * client minted, taken or in the file before, or a field that names a record
 * there is not. One expression over `refusal`, for the refusals this
 * resource's repository can make (`refusesImport`).
 */
const refusedAs = (resource: Resource): string => {
  const key = tsString(resource.key.name);
  const pointing = "{ path: refusal.field, message: NO_SUCH[refusal.field] }";
  const minted = resource.key.mintedBy === "client";

  return minted
    ? `refusal.kind === "taken" ? { path: ${key}, message: ${tsString(CSV_MESSAGES.taken)} } : ${
        dangles(resource)
          ? `refusal.kind === "repeated" ? { path: ${key}, message: ${tsString(CSV_MESSAGES.again)} } : ${pointing}`
          : `{ path: ${key}, message: ${tsString(CSV_MESSAGES.again)} }`
      }`
    : pointing;
};

/**
 * What a create asks of its body besides what storage asks: that it starts a
 * record where one starts, where the resource has a state. Asked of a row of
 * a file as well, which is a create that does not go through the handler.
 */
const startChecks = (resource: Resource): readonly string[] =>
  started(resource) === undefined ? [] : ["unstarted(parsed.data)"];

/**
 * A file of records taken in: read, each row made the body of a create, and
 * each such body held to everything a create's body is held to, by the same
 * lines. Then every record is stored or none is, by the repository.
 *
 * Everything is read and checked before anything is stored, and every issue
 * of the file is found and not only the first, so that a person fixes a file
 * once: the first hundred, by row and then as the validator says them, with
 * how many there were.
 */
const importing = (
  resource: Resource,
  names: ServerNames,
  guarded: boolean,
  kept: Kept | undefined,
): readonly string[] => [
  `createFromCsv: async (${taking(guarded, ["sent"])}) => {`,
  // Whoever may create may take in a file, and is asked the same way: first.
  ...mayOrRefuse(guarded, "create"),
  ...asSomebody(namesCaller(kept).create),
  "const file = await sent();",
  "",
  "if (file === TIMED_OUT) return OUT_OF_TIME;",
  "if (file === TOO_LARGE) return OVER_LIMIT;",
  "// A body that stopped arriving part way: what there is of it is no file.",
  "if (file === MALFORMED) return NOT_JSON;",
  "",
  "const read = csvRead(file);",
  "",
  `if (read.kind === "malformed") return { status: 400, body: { error: "malformed", row: read.row } };`,
  "if (read.header === undefined)",
  `return fileRejected([{ row: 1, path: "", message: ${tsString(CSV_MESSAGES.noHeader)} }]);`,
  "",
  "// The first row names the columns. Where any is no field a create takes, or is",
  "// named twice, nothing further is read: what the rows hold is not said of",
  "// columns that would not be stored.",
  "const columns = read.header.cells.map((cell) => unguarded(cell.text));",
  "const misnamed = unnamed(read.header, columns);",
  "",
  "if (misnamed.total > 0)",
  `return { status: 422, body: { error: "invalid", issues: misnamed.shown, total: misnamed.total } };`,
  "",
  "const past = read.rows[CSV_IMPORT_LIMIT];",
  "",
  "if (past !== undefined)",
  `return fileRejected([{ row: past.row, path: "", message: ${tsString(CSV_MESSAGES.tooMany)} }]);`,
  "",
  "// Each row as the body of a create, through the validator and the checks a",
  "// create's body goes through, in the order a create goes through them.",
  "const checked = await Promise.all(",
  "read.rows.map(async (row) => {",
  "const made = csvBody(columns, row);",
  "",
  `if ("issues" in made) return made;`,
  "",
  `const parsed = await ${names.inputSchema}.safeParseAsync(made.body);`,
  "",
  "if (!parsed.success)",
  "return {",
  "issues: parsed.error.issues.map((issue) => ({",
  "row: row.row,",
  `path: issue.path.map(String).join("."),`,
  `message: ${messageOf(resource)},`,
  "})),",
  "};",
  "",
  ...(joins(resource, kept)
    ? [
        "// Each row is a create, and is made for whoever sent the file as a create is.",
        "const input = withCaller(parsed.data, subject);",
      ]
    : []),
  `const refused = ${storageChecks(resource, true, [...(mostNamed(resource, kept) === undefined ? [] : ["overfull(input)"]), ...startChecks(resource)])};`,
  "",
  "return refused.length > 0",
  "? { issues: refused.map((issue) => ({ row: row.row, ...issue })) }",
  joins(resource, kept) ? ": { input };" : ": { input: parsed.data };",
  "}),",
  ");",
  `const issues = checked.flatMap((entry) => ("issues" in entry ? entry.issues : []));`,
  "",
  "if (issues.length > 0) return fileRejected(issues);",
  "",
  "const result = await repository.createAll(",
  // As the caller, where a create is: every row is filled with them, and
  // asked what a create is asked about what it points at.
  ...(asksWho(kept).create ? ["subject,"] : []),
  `checked.flatMap((entry) => ("input" in entry ? [entry.input] : [])),`,
  ");",
  "",
  ...(refusesImport(resource)
    ? [
        "// What storage refused is laid at the row of the record it refused.",
        `if (result.kind === "refused")`,
        "return fileRejected(",
        "result.refusals.map((refusal) => ({",
        "row: read.rows[refusal.index]?.row ?? 0,",
        `...(${refusedAs(resource)}),`,
        "})),",
        ");",
        "",
      ]
    : []),
  ...(tells(resource, kept) ? ["// Once for the file, however many it held.", "tell();", ""] : []),
  "return { status: 201, body: { created: result.count } };",
  "},",
];

/**
 * How many records a list with a cursor asks its repository for: one more
 * than the page wherever the page can say a `next`, and the page alone
 * wherever it cannot. The record more was once asked for in every order, and
 * under a sort with no cursor it was read and dropped.
 */
const limitAsked = (resource: Resource): readonly string[] =>
  cursorOrders(resource).kind === "some"
    ? [
        "// One more than the page, where the page is JSON and in an order that has a",
        "// cursor: asked for and not shown. That it came back is how a page knows a",
        "// record follows it, and so that it has a `next` to answer. A file has",
        "// nowhere to say one, and a page in an order with no cursor says none, so",
        "// each asks for itself and no more.",
        "limit: csv || offsetOnly(sort) ? limit : limit + 1,",
      ]
    : [
        "// One more than the page, where the page is JSON: asked for and not shown.",
        "// That it came back is how a page knows a record follows it, and so that it",
        "// has a `next` to answer. A file has nowhere to say one, and asks for itself.",
        "limit: csv ? limit : limit + 1,",
      ];

/**
 * How the comment on `afterOf` ends its sentence about a record made while
 * a list is read, in the list's own order. By where such a record lands
 * (`newRecordPlace`), because the sentence was once the same for every list and
 * was untrue of most: where no record is stamped with the moment it was made
 * a new one is as likely before a place as after it, and a client that read
 * on from a place it kept was never shown those.
 */
const NEW_RECORD_NOTES: Readonly<Record<NewRecordPlace, readonly string[]>> = {
  last: [
    " * a new record is usually after the place reached and not always, since two",
    " * made in one millisecond are in the order of their keys and a database stamps",
    " * a record when its transaction began.",
  ],
  inItsDay: [
    " * a new record is anywhere among those of its day. That order goes by the day",
    " * a record was made and then by its key, and nothing makes a new record's key",
    " * the largest. So this list is watched for new records by reading it again,",
    " * and not by reading on from a place that was kept.",
  ],
  anywhere: [
    " * a new record lands anywhere. That order is the key alone, since no record",
    " * here is stamped with when it was made, and nothing makes a new record's key",
    " * the largest. So this list is watched for new records by reading it again,",
    " * and not by reading on from a place that was kept.",
  ],
};

/**
 * The body a list answers as JSON: the page, and where the one after it
 * starts, in an order that has a cursor and where a record follows.
 */
const listedBody = (resource: Resource): readonly string[] => {
  const orders = cursorOrders(resource);

  // No `default` arm: a new case of which orders have a cursor has to say
  // what a page answers.
  switch (orders.kind) {
    case "none":
      return [
        "// The page as the repository answered it. No `next`: this list has no cursor",
        "// (`afterOf` says why), and `total` says how far it goes.",
        "body: { items: page.items, total: page.total },",
      ];
    case "every":
    case "some":
      return [
        "body: {",
        "items: page.items.slice(0, limit),",
        "total: page.total,",
        ...(orders.kind === "every"
          ? ["...(page.items.length > limit && last !== undefined"]
          : [
              "// And none in an order no cursor is made for: there a page says nothing of",
              "// what follows it, and `total` says how far the list goes.",
              "...(page.items.length > limit && last !== undefined && !offsetOnly(sort)",
            ]),
        "  ? { next: cursorOf(sort, last) }",
        "  : {}),",
        "},",
      ];
  }
};

/** How a write of a record that was there answers, and tells whoever follows changes where its list has a wake. */
const revisedCall = (resource: Resource, kept: Kept | undefined): string =>
  tellsOf(resource, kept).changed ? "return revisedAs(tellChanged," : "return revisedAs(";

const bodies = (
  resource: Resource,
  names: ServerNames,
  guarded: boolean,
  kept: Kept | undefined,
  guard: Guard | undefined,
): Readonly<Record<Operation, readonly string[]>> => ({
  list: [
    `list: async (${taking(guarded, ["url", "accept"])}) => {`,
    ...mayOrRefuse(guarded, "list"),
    ...asSomebody(namesCaller(kept).list),
    "// Behind an `&`, which is an empty pair and read as nothing. Handed the query",
    "// bare, the reader drops a `?` it starts with: a URL that ends `??limit=1`",
    "// would be read as `limit`, where its first parameter is named `?limit` and is",
    "// one this list does not have. Every generator's routes say that of it.",
    "const query = new URLSearchParams(`&${queryOf(url)}`);",
    ...(!narrowsList(resource)
      ? ["const unread = unanswerable(query);"]
      : ["const { filter, issues: unread } = narrowed(query);"]),
    "const { sort, issues: unsorted } = sortOf(query);",
    ...(cursored(resource)
      ? ["const { after, issues: unplaced } = afterOf(query, sort);"]
      : ["const unplaced = afterOf(query);"]),
    "// What is wrong with what narrows the list, then what is wrong with its order,",
    "// then with where it is read on from. A place is a place in an order, so where",
    "// the order asked for was refused there is none to read it in, and what is",
    "// wrong with the order is said alone.",
    "const issues = [...unread, ...unsorted, ...(unsorted.length > 0 ? [] : unplaced)];",
    "",
    "if (issues.length > 0) return rejected(issues);",
    "",
    // Asked after the query is read, so that a list asked for as CSV is refused
    // for what it is refused for as JSON, and in JSON: a problem is a problem.
    "const csv = asksForCsv(accept);",
    "// The same list either way, narrowed and sorted by the same lines. Only how",
    "// long it may be differs: see `CSV_LIMIT`.",
    "const [fallback, most] = csv ? [CSV_LIMIT, CSV_LIMIT] : [DEFAULT_LIMIT, MAX_LIMIT];",
    `const limit = Math.min(Math.max(wholeNumber(query.get("limit"), fallback), 1), most);`,
    `const page = await repository.list(${who(asksWho(kept).list)}{`,
    ...(cursored(resource)
      ? [
          ...limitAsked(resource),
          `offset: wholeNumber(query.get("offset"), 0),`,
          "...(after === undefined ? {} : { after }),",
        ]
      : [
          // No record more than the page: a list with no cursor has no `next`
          // to find out about.
          "limit,",
          `offset: wholeNumber(query.get("offset"), 0),`,
        ]),
    ...(narrowsList(resource) ? ["filter,"] : []),
    "// Only where one was asked for: a list with no `sort` is in the repository's",
    "// own order, and is told nothing about order at all.",
    "...(sort === undefined ? {} : { sort }),",
    "});",
    ...(cursored(resource)
      ? [
          "// The last record the page shows, which is where the page after it starts.",
          "const last = page.items[limit - 1];",
        ]
      : []),
    "",
    "return csv",
    "? {",
    "status: 200,",
    "csv: csvOf(page.items),",
    `filename: ${tsString(csvFilename(resource))},`,
    "rows: page.items.length,",
    "total: page.total,",
    "}",
    ": {",
    "status: 200,",
    ...listedBody(resource),
    "};",
    "},",
  ],
  read: [
    `read: async (${taking(guarded, ["raw"])}) => {`,
    ...mayOrRefuse(guarded, "read"),
    ...asSomebody(namesCaller(kept).read),
    ...readKey,
    `const record = await repository.read(${who(asksWho(kept).read)}id);`,
    "",
    "return record === undefined",
    "  ? NOT_FOUND",
    "  : { status: 200, body: record, etag: versionOf(record) };",
    "},",
  ],
  create: [
    `create: async (${taking(guarded, ["sent"])}) => {`,
    ...mayOrRefuse(guarded, "create"),
    ...asSomebody(namesCaller(kept).create),
    ...readBody,
    `const parsed = await ${names.inputSchema}.safeParseAsync(body);`,
    "",
    "if (!parsed.success) return invalid(parsed.error);",
    "",
    ...(joins(resource, kept)
      ? [
          "// Whoever makes a record is among those it is for, whatever the body said.",
          "// After the validator, so what is stored is still held to what the list may",
          "// hold, and before the repository, which is told nothing it has to check.",
          "const input = withCaller(parsed.data, subject);",
          `const refused = ${storageChecks(resource, true, [...(mostNamed(resource, kept) === undefined ? [] : ["overfull(input)"]), ...startChecks(resource)])};`,
          "",
          "if (refused.length > 0) return rejected(refused);",
          "",
        ]
      : refuse(resource, true, startChecks(resource))),
    `const result = await repository.create(${who(asksWho(kept).create)}${joins(resource, kept) ? "input" : "parsed.data"});`,
    "",
    ...(dangles(resource)
      ? [`if (result.kind === "dangling") return astray(result.field);`, ""]
      : []),
    ...(unshared(resource)
      ? [`if (result.kind === "taken") return shared(result.field);`, ""]
      : []),
    ...(tellsOf(resource, kept).made
      ? [
          "// Whoever follows the list looks for it now. That there is something is all they",
          "// are told: what they are given comes of their own statement.",
          `if (result.kind === "created") tell();`,
          "",
        ]
      : []),
    `return result.kind === "conflict"`,
    `  ? { status: 409, body: { error: "conflict" } }`,
    "  : {",
    "      status: 201,",
    "      body: result.record,",
    "      etag: versionOf(result.record),",
    // `encodeURIComponent` throws on half a surrogate pair. It cannot meet
    // one here: a key the client minted was checked for exactly that before
    // the record was stored, and one the server minted is a uuid or a number.
    `      location: encodeURIComponent(String(${access("result.record", resource.key.name)})),`,
    "    };",
    "},",
    ...(takesCsv(resource) ? importing(resource, names, guarded, kept) : []),
  ],
  update: [
    `update: async (${taking(guarded, ["raw", "sent", "ifMatch"])}) => {`,
    ...mayOrRefuse(guarded, "update"),
    ...asSomebody(namesCaller(kept).update),
    // The key first: text that cannot be a key names no record, whatever was
    // sent to it, and is answered with the body unread. A key that can be one
    // is not looked up before the body is read, so a body over the limit is a
    // 413 whether or not the record exists.
    ...readKey,
    ...readBody,
    ...(resource.key.mintedBy === "client"
      ? [
          "// The address names the record. The key is written into the body before it",
          "// is validated, so a body may leave it out and cannot contradict the URL.",
          `const parsed = await ${names.inputSchema}.safeParseAsync(`,
          `isRecord(body) ? { ...body, ${keyText(resource.key.name)}: id } : body,`,
          ");",
        ]
      : [`const parsed = await ${names.inputSchema}.safeParseAsync(body);`]),
    "",
    "if (!parsed.success) return invalid(parsed.error);",
    "",
    // The key came from the URL, so it addressed something: only the body's
    // values are left to check.
    ...refuse(resource, false),
    ...(replaces(kept, resource)
      ? [
          "// Told which record it may write over, a replace is a revise of every field:",
          "// the repository shows it the record as it is held, and writes over that one",
          "// and no other.",
          "if (ifMatch !== undefined)",
          revisedCall(resource, kept),
          `await repository.revise(${who(asksWho(kept).revise)}id, async (current) =>`,
          "matches(ifMatch, current)",
          `? { kind: "write", input: parsed.data }`,
          `: { kind: "refuse", refusal: CHANGED },`,
          "),",
          ");",
          "",
          "const result = await repository.update(id, parsed.data);",
          "",
          ...(tellsOf(resource, kept).changed
            ? [`if (result.kind === "updated") tellChanged();`, ""]
            : []),
          "// No `default`: a new way for a replace to end has to be answered here.",
          "switch (result.kind) {",
          `case "updated":`,
          "return { status: 200, body: result.record, etag: versionOf(result.record) };",
          `case "missing":`,
          "return NOT_FOUND;",
          ...(dangles(resource) ? [`case "dangling":`, "return astray(result.field);"] : []),
          ...(unshared(resource) ? [`case "taken":`, "return shared(result.field);"] : []),
          "}",
        ]
      : [
          "// A replace is a revise of every field, whether or not it names a version:",
          "// the repository shows it the record as it is held, which is where a write is",
          "// asked what only the record can answer, and writes over that one and no",
          "// other. There is no replace that is told a key and shown nothing.",
          revisedCall(resource, kept),
          `await repository.revise(${who(asksWho(kept).revise)}id, async (current) => {`,
          ...theirs(kept?.update, "writableBy"),
          `if (ifMatch !== undefined && !matches(ifMatch, current)) return { kind: "refuse", refusal: CHANGED };`,
          "",
          ...movingOn(resource, guard),
          ...staying(kept),
          `return { kind: "write", input: parsed.data };`,
          "}),",
          ");",
        ]),
    "},",
    `revise: async (${taking(guarded, ["raw", "sent", "ifMatch"])}) => {`,
    // A revise is an update, to whoever wrote the rules: one rule covers both.
    ...mayOrRefuse(guarded, "update"),
    ...asSomebody(namesCaller(kept).update),
    // The same order as a replace, and for the same reason: what can be said
    // of the request alone is said before the record is asked for.
    ...readKey,
    ...readBody,
    "// The repository shows this the record as it is held, and writes what it",
    "// makes over that record and no other. It may be asked more than once.",
    revisedCall(resource, kept),
    `await repository.revise(${who(asksWho(kept).revise)}id, async (current) => {`,
    ...theirs(kept?.update, "writableBy"),
    "// The version first: a body that would be refused for what it holds is not",
    "// looked at when it was written for a record that has since changed.",
    `if (ifMatch !== undefined && !matches(ifMatch, current)) return { kind: "refuse", refusal: CHANGED };`,
    "",
    `const parsed = await ${names.inputSchema}.safeParseAsync(`,
    // A body that is not an object is handed over as it is, and the validator
    // says what a replace would have been told.
    resource.key.mintedBy === "client"
      ? `isRecord(body) ? { ...revisedBy(current, body), ${keyText(resource.key.name)}: id } : body,`
      : "isRecord(body) ? revisedBy(current, body) : body,",
    ");",
    "",
    `if (!parsed.success) return { kind: "refuse", refusal: invalid(parsed.error) };`,
    "",
    ...movingOn(resource, guard),
    ...staying(kept),
    `const refused = ${unheld(resource)};`,
    "",
    "return refused.length > 0",
    `? { kind: "refuse", refusal: rejected(refused) }`,
    `: { kind: "write", input: parsed.data };`,
    "}),",
    ");",
    "},",
  ],
  delete: [
    `remove: async (${taking(guarded, ["raw", "ifMatch"])}) => {`,
    ...mayOrRefuse(guarded, "delete"),
    ...asSomebody(namesCaller(kept).delete),
    ...readKey,
    "// Told which record it may remove, the repository shows this the record as it",
    "// is held, and removes that one and no other.",
    // The refusal's type is said, and not left for the compiler to work out from
    // the function handed over. Worked out, it took in `undefined` wherever the
    // project's own options do not have `exactOptionalPropertyTypes`: the two
    // objects the function may return are then read as each lacking the other's
    // keys, and a refusal that may be lacking is no answer.
    `const removal = await repository.remove<${names.answerType}>(`,
    ...(asksWho(kept).remove ? ["subject,"] : []),
    "id,",
    ...(kept?.delete === undefined
      ? [
          "ifMatch === undefined",
          "? undefined",
          ": async (current) =>",
          `matches(ifMatch, current) ? { kind: "remove" } : { kind: "refuse", refusal: CHANGED },`,
        ]
      : [
          "// Shown the record whether or not a version was named: whether it is the",
          "// caller's to delete is asked of the record as it is held, and a remove",
          "// that was shown nothing would ask nobody.",
          "async (current) =>",
          "!removableBy(current, subject)",
          `? { kind: "refuse", refusal: notTheirs(caller) }`,
          ": ifMatch === undefined || matches(ifMatch, current)",
          `? { kind: "remove", leave: MAY_GO }`,
          `: { kind: "refuse", refusal: CHANGED },`,
        ]),
    ");",
    "",
    "// No `default`: a new way for a remove to end has to be answered here.",
    "switch (removal.kind) {",
    `case "removed":`,
    "return { status: 204 };",
    `case "refused":`,
    "return removal.refusal;",
    `case "missing":`,
    "return NOT_FOUND;",
    `case "contended":`,
    "return CONTENDED;",
    ...(pinned(resource)
      ? [
          `case "referenced":`,
          "// Still there: something holds its key. What does is said, so that whoever",
          "// asked knows what to remove or point elsewhere first.",
          `return { status: 409, body: { error: "referenced", by: removal.by } };`,
        ]
      : []),
    "}",
    "},",
  ],
});

/**
 * What the handlers' own comment says a list is narrowed by: nothing, a value
 * a field holds, a range of one, or both. Said for what this list has, so that
 * the comment describes no parameter the map below it lacks.
 */
const narrowedBy = (resource: Resource): readonly string[] => {
  const exact = filterFields(resource).length > 0;
  const ranged = rangeFields(resource).length > 0;
  const searched = containsFields(resource).length > 0;
  const ends = `\`${RANGE_FROM}\` or \`${RANGE_TO}\``;
  const contained = `\`${CONTAINS}\``;

  // Each written out whole: a sentence put together from halves reads like
  // one in none of them. A list with a `.contains` always has a filter, which
  // is of the same text.
  return exact && ranged && searched
    ? [
        " * A parameter in `FILTERS` named for a field narrows it to the records that",
        ` * hold exactly the value given. One that ends ${ends} narrows it to`,
        " * the records that hold at least, or at most, the value given in the field",
        ` * named before it, and one that ends ${contained} to the records whose text`,
        " * there contains the text given. Any other, `limit`, `offset`, `after` and",
        " * `sort` apart, is a 422.",
      ]
    : exact && searched
      ? [
          " * A parameter in `FILTERS` named for a field narrows it to the records that",
          ` * hold exactly the value given. One that ends ${contained} narrows it to the`,
          " * records whose text in the field named before it contains the text given.",
          " * Any other, `limit`, `offset`, `after` and `sort` apart, is a 422.",
        ]
      : exact && ranged
        ? [
            " * A parameter in `FILTERS` named for a field narrows it to the records that",
            ` * hold exactly the value given. One that ends ${ends} narrows it to`,
            " * the records that hold at least, or at most, the value given in the field",
            " * named before it. Any other, `limit`, `offset`, `after` and `sort` apart,",
            " * is a 422.",
          ]
        : exact
          ? [
              " * Each parameter in `FILTERS` narrows it to the records that hold exactly the",
              " * value given. Any other, `limit`, `offset`, `after` and `sort` apart, is a",
              " * 422.",
            ]
          : ranged
            ? [
                ` * Each parameter in \`FILTERS\` is an end of a range: one that ends ${ends}`,
                " * narrows it to the records that hold at least, or at most, the value given",
                " * in the field named before it. Any other, `limit`, `offset`, `after` and",
                " * `sort` apart, is a 422.",
              ]
            : [
                " * It is narrowed by nothing, so any parameter but `limit`, `offset`, `after`",
                " * and `sort` is a 422.",
              ];
};

/**
 * What the handlers' own comment says of reading a list on: by a cursor, by
 * a cursor in some orders, or by `offset` alone.
 */
const readOnBy = (resource: Resource): readonly string[] => {
  const byCursor = [
    " * A page says where the one after it starts, as `next`, where a record follows",
    " * it: a cursor, which `after` takes back. The records after a cursor are the",
    " * ones that follow its place in the order the list is in. Read from `next` to",
    " * `next`, a list shows once every record that was there when the reading began",
    " * and is still there, and one written meanwhile may be shown or not (`afterOf`",
    " * says why). An `offset` counts from the start again, and repeats a record or",
    " * skips one when another is made or removed. `after` is a 422 with an",
    " * `offset`, where it is no cursor, and where it was made under another order",
    " * than the one asked for.",
  ];

  // No `default` arm: a new case of which orders have a cursor has to say
  // how such a list is read on.
  switch (cursorOrders(resource).kind) {
    case "every":
      return byCursor;
    case "some":
      return [
        ...byCursor,
        " *",
        " * Not every order has a cursor. Sorted by a field of long text (`offsetOnly`)",
        " * a page says no `next`, `after` is a 422, and the list is read on by",
        " * `offset`, as far as `total`.",
      ];
    case "none":
      return [
        " * A list is read on by `offset`, as far as `total`, and that only: it counts",
        " * from the start again, and repeats a record or skips one when another is made",
        " * or removed. This list has no cursor, since a cursor holds the key and the",
        " * key is text of no length a cursor has room for (`afterOf`). So a page says",
        " * no `next`, and `after` is a 422 in every order.",
      ];
  }
};

const summaries = (resource: Resource): Readonly<Record<Operation, string>> => ({
  list: `list     200 with a page: limit (1 to ${MAX_LIMIT}, default ${DEFAULT_LIMIT}), from an offset${
    cursored(resource) ? " or after a cursor" : ""
  }${
    narrowsList(resource) ? ", narrowed by its filters" : ""
  }, in the order \`${SORT_PARAMETER}\` asks for, or as CSV where \`Accept\` asks (limit up to ${CSV_LIMIT}, the default); 422 for a parameter it does not have`,
  read: "read     200 with the record and its version, or 404",
  // A 409 is said of a create only where one can be answered: where the
  // client mints the key and may send one that is taken. A revise can come to
  // one whoever mints it, which is what `conflicts` is about.
  create: [
    resource.key.mintedBy === "client"
      ? "create   201 with the record and its location, 422 with issues, or 409"
      : "create   201 with the record and its location, or 422 with issues",
    ...(takesCsv(resource)
      ? [
          " *   createFromCsv   a file of records: 201 with how many it stored, 400 with the row it is no CSV on, or 422 with issues and their rows, and none stored",
        ]
      : []),
  ].join("\n"),
  update: [
    "update   replaces: 200 with the record, 422 with issues, 404, 409, or 412",
    " *   revise   replaces the fields a body names: 200 with the record, 422 with issues, 404, 409, or 412",
  ].join("\n"),
  delete: "remove   204, 404, 409, or 412",
});

/**
 * `guard` is what the binding carries: present only for a resource that asks
 * who is calling (see `ServerBinding.guard`). Left out, the module is the one
 * a project with no rules gets, to the character.
 *
 * `audited` is what the project puts on record (`ServerBinding.audited`). Left
 * out, that is its writes, and the module is the one written before there was
 * anything to choose, to the character.
 */
export const emitHandlers = (
  resource: Resource,
  names: ServerNames,
  guard?: Guard,
  audited?: Audited,
  scoped?: Kept,
): string => {
  const guarded = guard !== undefined;
  // Nothing is kept of a caller where nobody is asked who they are: see
  // `ServerBinding.kept`.
  const kept = guarded ? scoped : undefined;
  const records = putsOnRecord(resource, audited);
  const signature = signatures(
    names,
    guarded,
    (operation) => onRecord(operation, audited),
    takesCsv(resource),
  );
  const body = bodies(resource, names, guarded, kept, guard);
  const modelTypes = [
    // A list answered as CSV writes records, and names their type to. So does
    // what says whose a record is to change.
    ...(versions(resource) ||
    supports(resource, "list") ||
    kept?.update !== undefined ||
    kept?.delete !== undefined
      ? [names.recordType]
      : []),
    // Only the year check is written in terms of the input's own type, and
    // what puts a create's caller in the list that says who a record is for.
    ...(readsBody(resource) && (storedDates(resource).length > 0 || joins(resource, kept))
      ? [names.inputType]
      : []),
    ...(addressesOne(resource) ? [names.keyType] : []),
  ];
  const repositoryTypes = [
    ...(narrowsList(resource) ? [names.filterType] : []),
    ...(supports(resource, "list") ? [names.pageType] : []),
    // A place is named only by what reads a cursor into one.
    ...(cursored(resource) ? [names.placeType] : []),
    ...(supports(resource, "list") ? [names.sortType] : []),
    names.repositoryType,
    ...(supports(resource, "update") ? [names.revisionType] : []),
    ...(supports(resource, "delete") && kept?.delete !== undefined ? [names.leaveType] : []),
    ...(dangles(resource) ? [names.referenceType] : []),
    ...(unshared(resource) ? [names.uniqueType] : []),
    ...(pinned(resource) ? [names.referrerType] : []),
  ];

  return [
    ...(readsBody(resource) ? [`import type { z } from "zod";`, ""] : []),
    ...(readsBody(resource) ? [`import { ${names.inputSchema} } from "./${MODEL_MODULE}";`] : []),
    ...(modelTypes.length > 0
      ? [`import type { ${modelTypes.join(", ")} } from "./${MODEL_MODULE}";`]
      : []),
    `import type { ${repositoryTypes.join(", ")} } from "./${REPOSITORY_MODULE}";`,
    "",
    ...problemType(resource, names, guard, kept),
    ...answerType(resource, names, guard, kept),
    ...(guarded ? callerTypes : []),
    ...(records ? auditTypes(resource, guarded, audited) : follows(resource) ? arrivedType : []),
    ...(follows(resource)
      ? [...followAnswerType(names), ...followingType(tells(resource, kept))]
      : []),
    "/**",
    ` * What each operation on ${article(nounOf(resource))} ${nounOf(resource)} answers, with no web framework in it:`,
    " *",
    ...resource.operations.map((operation) => ` *   ${summaries(resource)[operation]}`),
    " *",
    ...(readsBody(resource)
      ? [
          " * Each takes a request's parts as plain values (a key as the text in the URL)",
          " * and resolves an answer. A body is taken as a function that reads it and",
          " * resolves whatever the JSON held. None of them throws for anything a client",
          " * can send.",
        ]
      : [
          " * Each takes a request's parts as plain values (a key as the text in the URL)",
          " * and resolves an answer. None of them throws for anything a client can send.",
        ]),
    ...(guard === undefined
      ? []
      : [
          " *",
          " * Each takes the caller first, and asks whether that caller may before it",
          " * looks at anything else: 401 for one the app could not identify, where the",
          forbids(guard)
            ? " * operation is not open to anyone, and 403 for one it could who lacks the role."
            : " * operation is not open to anyone.",
          " * A caller who may not is told nothing else about the request or the record.",
        ]),
    ...(kept === undefined || !forbidsByRecord(kept) ? [] : keptInWords(resource, kept)),
    ...movesInWords(resource, guard),
    ...(!records
      ? []
      : keepsReads(audited)
        ? [
            " *",
            ` * Each takes last how the request arrived (\`${ARRIVED_TYPE}\`): which request it was`,
            " * and where it came from, as whatever binds these to a web framework found",
            " * out. It decides nothing about the answer, and is here to go on record.",
          ]
        : [
            " *",
            ` * Each that changes a record takes last how the request arrived (\`${ARRIVED_TYPE}\`):`,
            " * which request it was and where it came from, as whatever binds these to a",
            " * web framework found out. It decides nothing about the answer, and is here",
            " * to go on record.",
          ]),
    ...(conditional(resource)
      ? [
          " *",
          " * Each that writes over a record takes what the request's `If-Match` header",
          " * held, or nothing where none was sent. Nothing: it writes over whatever is",
          " * there. A version (the `etag` a record was answered with): it writes only",
          " * over that record as it was, and answers 412 where someone has written to",
          " * it since, with nothing written. A 409 is a record written to every time",
          " * this was about to write: the request can be sent again as it is.",
        ]
      : []),
    ...(dangles(resource)
      ? [
          " *",
          " * A write that names a record there is not, in a field that holds another",
          " * record's key, is a 422 with that field: nothing was written.",
        ]
      : []),
    ...(unshared(resource)
      ? [
          " *",
          " * A write of a value another record has, in a field whose value is no other",
          " * record's, is a 422 with that field: nothing was written.",
        ]
      : []),
    ...(pinned(resource)
      ? [
          " *",
          " * A remove of a record that another points at is a 409 that says what points",
          " * at it (`referenced`): it is still there.",
        ]
      : []),
    ...(supports(resource, "list")
      ? [
          " *",
          " * A list takes the request's URL, or its path and query, as the framework has",
          " * it, and reads the query itself: every framework parses one differently, and",
          " * which parameters were sent has to be one answer.",
          ...narrowedBy(resource),
          " * `sort` names one of `SORTS`, with a `-` before it for the largest first, and",
          " * is a 422 where it names anything else.",
          " *",
          ...readOnBy(resource),
          " *",
          " * A list also takes what the request's `Accept` header held, or nothing where",
          ` * none was sent. One that asks for \`${CSV_MEDIA_TYPE}\` (\`asksForCsv\`) is answered with the`,
          " * same records as CSV: narrowed and sorted alike, and refused alike, in JSON.",
          ` * Its \`limit\` is up to ${CSV_LIMIT}, and that when none is given.`,
        ]
      : []),
    ...(follows(resource) ? followHandlerNote(guarded) : []),
    ...(takesCsv(resource)
      ? [
          " *",
          " * `createFromCsv` takes what a binding read of a body whose `Content-Type` is",
          " * `text/csv` (`sendsCsv`), up to `MAX_CSV_BYTES`: a file of records, its first",
          " * row naming the columns, each a field a create takes. Each row is the body of",
          " * a create, held to all a create's body is held to, and every one of them is",
          " * stored or none is.",
        ]
      : []),
    ...(readsBody(resource)
      ? [
          " *",
          " * A body is read last, by calling `sent`: after the key is known to be one,",
          " * and before the repository is asked anything. Whatever refuses a request",
          " * without its body does so with the body unread. One that could not be",
          " * handed over resolves as what was wrong with it, and is answered:",
          " * `UNSUPPORTED` for one whose `Content-Type` did not say it was JSON, which",
          " * was not read (415, see `sendsJson`), `MALFORMED` for one that was not JSON",
          " * (400), `TOO_LARGE` for one over `MAX_BODY_BYTES` (413), `TIMED_OUT` for one",
          " * the request ran out of time before reading (408).",
          " *",
          " * A 422 is for a body the schema rejects, and also for one it accepts that no",
          " * storage could hold. Both are refused before a repository is asked, so a",
          " * write either happens whole or does not happen.",
        ]
      : []),
    " */",
    `export type ${names.handlersType} = Readonly<{`,
    ...resource.operations.map((operation) => signature[operation]),
    ...(follows(resource) ? [followSignature(names, guarded)] : []),
    "}>;",
    "",
    ...(guard === undefined ? [] : guarding(resource, names, guard, kept)),
    ...helpers(resource, names, kept),
    ...(guard === undefined ? [] : keeping(resource, names, kept)),
    ...moving(resource, names, guard),
    ...(follows(resource) ? followHelpers(resource, names, guard, kept, audited) : []),
    ...(records
      ? [
          "/** What each operation answers, with nothing put on record of it. */",
          `const answering = (repository: ${names.repositoryType}${tellsOf(resource, kept).made ? ", tell: () => void" : ""}${tellsOf(resource, kept).changed ? ", tellChanged: () => void" : ""}): ${follows(resource) ? `Omit<${names.handlersType}, "follow">` : names.handlersType} => ({`,
          ...resource.operations.flatMap((operation) => body[operation]),
          "});",
          "",
          ...auditing(resource, names, guarded, audited, kept),
          ...(guarded ? ["", ...unidentified(resource, audited)] : []),
        ]
      : [
          `export const ${names.handlersFactory} = (repository: ${names.repositoryType}${follows(resource) ? `, following: ${FOLLOWING_TYPE} = {}` : ""}): ${names.handlersType} => ({`,
          ...resource.operations.flatMap((operation) => body[operation]),
          ...(follows(resource) ? ["follow: followed(repository, following),"] : []),
          "});",
        ]),
    "",
  ].join("\n");
};

/** What the handlers module exports through the resource folder's index. */
export const handlersExports = (
  resource: Resource,
  names: ServerNames,
  guard?: Guard,
  audited?: Audited,
): Readonly<{ values: readonly string[]; types: readonly string[] }> => ({
  values: [names.handlersFactory],
  types: [
    ...(refusesRequests(resource) ? [names.issueType] : []),
    ...(takesCsv(resource) ? [names.rowIssueType] : []),
    names.problemType,
    names.answerType,
    // What an app's own `identify` is written against, and a test's caller.
    ...(guard === undefined ? [] : [CALLER_TYPE, IDENTIFY_TYPE]),
    // What an app's own `audit` is written against, and what whoever calls a
    // handler that is put on record hands it.
    ...(putsOnRecord(resource, audited)
      ? [ARRIVED_TYPE, AUDIT_ENTRY_TYPE, AUDIT_TYPE]
      : follows(resource)
        ? [ARRIVED_TYPE]
        : []),
    ...(follows(resource) ? [names.followAnswerType, FOLLOWING_TYPE] : []),
    names.handlersType,
  ],
});
