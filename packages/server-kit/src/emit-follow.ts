import { tsString } from "@formationjs/core";
import type { Audited, Resource, SortField } from "@formationjs/resource";
import { narrowsList, ownOrderFields } from "@formationjs/resource";

import type { Guard } from "./adapters.js";
import type { ServerNames } from "./names.js";
import {
  ARRIVED_TYPE,
  AUDIT_TYPE,
  CALLER_TYPE,
  FOLLOWING_TYPE,
  access,
  keyText,
  nounOf,
} from "./names.js";
import { asksWho, namesCaller } from "./records.js";
import type { Kept } from "./records.js";

/**
 * Following a list: what the handlers module of a resource that can be
 * followed (`Resource.followed`) has in it besides, and nothing of any other's.
 *
 * A follower is sent the list's records and then each new one, as server-sent
 * events on one connection. There is no bus and no notification behind it: the
 * server asks the repository again, every two seconds, for what follows a
 * place in the list's own order. Three things decided that.
 *
 * - **A statement is the only source of records.** Which records a caller is
 *   given is a clause of every statement that reads them, so a stream made of
 *   statements keeps the rules a list keeps, with nothing to keep them a second
 *   time. A record pushed to a connection would need the rules worked out
 *   again in another language, for a caller who may have changed since.
 * - **It works over every repository there is**, one in memory and one written
 *   by hand among them, and with any number of processes, since none of them
 *   has to hear of a record another one made.
 * - **Nothing is held between two turns but places and keys.** What a caller
 *   may see is asked afresh each turn, of who they are then.
 *
 * The one hard part is which records are new. A database stamps a record when
 * its transaction begins and shows it when that commits, so a record can turn
 * up *behind* one already sent. `turnOf`, below, is the whole of the answer: a
 * pure function, held to its promise by `laws/following.test.ts` over clocks
 * that disagree and writes that finish late.
 *
 * Everything a framework sends is made here, headers and bytes alike, so the
 * three TypeScript bindings cannot differ in it.
 */

/** The media type a list is asked for as events by, and answered in. */
export const EVENTS_MEDIA_TYPE = "text/event-stream";

/** Whether a resource's list can be followed. */
export const follows = (resource: Resource): boolean => resource.followed === true;

/**
 * What a follower is held to, and what a process is. Exported for the API's
 * description and the README of a project, which say the same numbers.
 *
 * - `turn`: how long after one statement the next is asked. Two seconds is
 *   soon enough for a person and seldom enough for a database: a statement a
 *   connection every two seconds, over an index the list already has or not.
 * - `late`: how long a write may take to become visible and still be sent.
 * - `sent`: how many records made in that time a connection remembers having
 *   sent before it stops to let some of them grow old.
 * - `life`: how long a connection is kept. One that outlived every token and
 *   every deployment would be asked who it is by nothing but itself, and a
 *   caller identified by a certificate has no token to expire.
 */
export const FOLLOW = {
  page: 200,
  turn: 2_000,
  late: 30_000,
  sent: 10_000,
  life: 900_000,
  open: 200,
  each: 6,
  atOnce: 4,
  retryAfter: 5,
} as const;

/** The first moment of the year 1, the first a database's calendar and ISO text both have. */
const FIRST_MOMENT = -62_135_596_800_000;

/** What a query that follows a list is told of a parameter that puts a page in its place. */
export const NOT_FOLLOWED =
  "Cannot be given for a list that is followed, which is in the list's own order";

/** The parameters that say which page of a list, or in what order: none is a follower's to give. */
export const UNFOLLOWED_PARAMETERS = ["sort", "offset", "limit"] as const;

/** What a refusal to open one more connection says went wrong, by its status. */
export const followProblems: readonly string[] = [
  `Readonly<{ error: "too_many" }>`,
  `Readonly<{ error: "busy" }>`,
];

/**
 * What following is given by whoever runs the service. One text for each
 * resource's handlers and for the app that hands one to all of them.
 */
export const followingType: readonly string[] = [
  "/**",
  " * What following a list is given by whoever runs the service. All of it may be",
  " * left out.",
  " *",
  " * `leaving` is aborted when this process is about to stop: every list being",
  " * followed is then closed in order, and whoever followed it asks again and",
  " * reaches a process that is staying. Without it a stop waits for them, and cuts",
  " * them off when it has waited long enough.",
  " *",
  " * `wait` and `now` are the time: a pause that ends early when its signal is",
  " * aborted, and a clock in milliseconds that never goes back. A test passes its",
  " * own, and then no test sleeps.",
  " *",
  ` * \`gate\` lets a statement through when there is room for one. At most ${FOLLOW.atOnce} are in`,
  " * flight at a time in a process, however many are following, so that followers",
  " * cannot take every connection the database has. The app makes one and hands it",
  " * to every resource; a resource handed none makes its own.",
  " */",
  `export type ${FOLLOWING_TYPE} = Readonly<{`,
  "leaving?: AbortSignal;",
  "wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;",
  "now?: () => number;",
  "gate?: <T>(ask: () => Promise<T>) => Promise<T>;",
  "}>;",
  "",
];

/** What lets a number of statements through at a time: in each resource's handlers, and in the app. */
export const gateFunction: readonly string[] = [
  "/**",
  " * Lets `most` through at a time, and the rest in the order they came. Who is",
  " * waiting, and how many are through, change as they come and go: the two things",
  " * here that do.",
  " */",
  `const atMost = (most: number): NonNullable<${FOLLOWING_TYPE}["gate"]> => {`,
  "const waiting = new Set<() => void>();",
  "const through = { count: 0 };",
  "",
  "return async (ask) => {",
  "if (through.count >= most) await new Promise<void>((go) => waiting.add(go));",
  "else through.count += 1;",
  "",
  "try {",
  "return await ask();",
  "} finally {",
  "const [next] = waiting;",
  "",
  "// The place is handed on to whoever is next, and only given up where nobody",
  "// is: given up first, somebody who has just come would take it before them.",
  "if (next === undefined) through.count -= 1;",
  "else {",
  "waiting.delete(next);",
  "next();",
  "}",
  "}",
  "};",
  "};",
  "",
];

/** The stamp a followed list is in the order of, which it was refused without. */
const firstStamp = (resource: Resource): SortField => {
  const [first] = ownOrderFields(resource);

  if (first === undefined) {
    // `resourceFromForm` refuses to follow such a list, so none gets here.
    throw new Error(`"${resource.name}" is followed, and its list is in no order of time.`);
  }

  return first;
};

/** Whether a record holds that stamp as a `Date`, and not as text. */
const heldAsDate = (resource: Resource, name: string): boolean =>
  resource.fields.some(
    (field) =>
      field.path[field.path.length - 1] === name &&
      field.shape.kind === "date" &&
      field.shape.encoding === "date-object",
  );

/** The answer a request to follow comes to: any other answer, or one of three of its own. */
export const followAnswerType = (names: ServerNames): readonly string[] => [
  "/**",
  " * What a request to follow the list is answered with: what any request may be, or",
  " * the events, or a refusal to open one more connection. `events` is the body of a",
  " * 200 that goes on until it is closed, sent with `EVENT_HEADERS`. `retryAfter` is",
  " * in seconds, and goes out as the `Retry-After` header.",
  " */",
  `export type ${names.followAnswerType} =`,
  `  | ${names.answerType}`,
  "  | Readonly<{ status: 200; events: ReadableStream<Uint8Array> }>",
  `  | Readonly<{ status: 429 | 503; body: ${names.problemType}; retryAfter: number }>;`,
  "",
];

/** `follow`, as the handlers' type declares it. */
export const followSignature = (names: ServerNames, guarded: boolean): string =>
  `follow: (${[...(guarded ? [`who: () => Promise<${CALLER_TYPE}>`] : []), "url: string", `arrived: ${ARRIVED_TYPE}`].join(", ")}) => Promise<${names.followAnswerType}>;`;

/** `following`, as a binding's routes and factory pass it on after everything else, with its comma. */
export const followArgument = (resource: Resource): string =>
  follows(resource) ? ", following" : "";

/** What the comment over a binding's routes says of `following`, and of the address having a third answer. */
export const followNote: readonly string[] = [
  " *",
  ` * The list can be followed: a GET whose \`Accept\` asks for \`${EVENTS_MEDIA_TYPE}\` is`,
  " * answered with its records and then each new one, on a connection that stays",
  " * open. `following` is what that is given by whoever runs the service, all of it",
  " * optional: a signal that the process is about to stop, for one.",
];

/** What the comment over the handlers' type says of `follow`. */
export const followHandlerNote = (guarded: boolean): readonly string[] => [
  " *",
  " * `follow` answers a list whose `Accept` asks for events (`asksForEvents`): the",
  " * records it holds and then each new one, on one connection. It takes",
  ...(guarded
    ? [
        " * how to find out who is calling and not who is, because it asks again before",
        " * every statement: a caller whose token has expired, or who has lost the role,",
        " * is sent nothing more. ",
      ].map((line) => line.trimEnd())
    : [" * how the request arrived, which names it in the log should it fail later."]),
];

/**
 * Whether a request asks for the list as events, beside `asksForCsv`: both
 * read the header through `weighing`, which is in a followed resource's
 * module alone.
 */
export const asksForEvents = (csvMediaType: string): readonly string[] => [
  "/**",
  ` * Whether a request's \`Accept\` header asks to follow the list: it names`,
  ` * \`${EVENTS_MEDIA_TYPE}\` itself, with a weight above nothing, and weighs neither JSON`,
  " * nor CSV more. A wildcard is never a request for it. A client that takes",
  " * anything has always been answered a page, and would wait here for the end of",
  " * an answer that has none. Asked before `asksForCsv`, so of two weighed alike it",
  " * is this one.",
  " */",
  "export const asksForEvents = (accept: string | undefined): boolean => {",
  "const weightOf = weighing(accept);",
  "",
  "if (weightOf === undefined) return false;",
  "",
  `const events = weightOf(${tsString(EVENTS_MEDIA_TYPE)}) ?? 0;`,
  "",
  "return (",
  "events > 0 &&",
  `events >= (weightOf(${tsString(csvMediaType)}) ?? 0) &&`,
  "events >= jsonWeight(weightOf)",
  ");",
  "};",
  "",
];

/** The turn: the state a connection has, and the pure function that moves it on. */
const turning = (resource: Resource, names: ServerNames): readonly string[] => {
  const stamp = firstStamp(resource).name;
  const key = resource.key.name;
  const others = ownOrderFields(resource).slice(1);
  const at = (milliseconds: string): string => {
    const moment = `new Date(Math.max(${milliseconds}, FIRST_MOMENT))`;

    return heldAsDate(resource, stamp) ? moment : `${moment}.toISOString()`;
  };

  return [
    "// How many records one statement asks for, how long after one the next is",
    "// asked, how long a write may take and still be sent, how many records made in",
    "// that time are remembered, and how long a connection is kept. In milliseconds.",
    `const FOLLOW_PAGE = ${FOLLOW.page};`,
    `const FOLLOW_TURN = ${FOLLOW.turn.toLocaleString("en-US").replaceAll(",", "_")};`,
    `const FOLLOW_LATE = ${FOLLOW.late.toLocaleString("en-US").replaceAll(",", "_")};`,
    `const FOLLOW_SENT = ${FOLLOW.sent.toLocaleString("en-US").replaceAll(",", "_")};`,
    `const FOLLOW_LIFE = ${FOLLOW.life.toLocaleString("en-US").replaceAll(",", "_")};`,
    "",
    "// The first moment of the year 1: before it there is no stamp a database holds.",
    `const FIRST_MOMENT = ${FIRST_MOMENT.toLocaleString("en-US").replaceAll(",", "_")};`,
    "",
    "/**",
    " * Where a connection has got to: what its next statement asks, and what has to be",
    " * remembered so that nothing is missed and nothing is sent twice.",
    " *",
    " * A pass is a run of statements, each read on from the last, that ends when one",
    " * comes back short of a page. `began` is when the pass under way began, by this",
    " * process's clock, and `start` the place it began after; `from` is the place the",
    " * next statement reads after. Every record stamped before `done` was read by a pass",
    " * that has ended. `lead` is how far the database's clock is ahead of this one's, at",
    " * the least. `sent` is the records already sent that a pass will come to again,",
    " * each with its stamp. `rest` is a moment before which nothing is asked.",
    " */",
    "type Followed = Readonly<{",
    `from: ${names.placeType} | undefined;`,
    `start: ${names.placeType} | undefined;`,
    "began: number | undefined;",
    "rest: number | undefined;",
    "done: number;",
    "lead: number;",
    "sent: ReadonlyMap<string, number>;",
    "current: boolean;",
    "}>;",
    "",
    `const stampOf = (record: Pick<${names.recordType}, ${tsString(stamp)}>): number => new Date(${access("record", stamp)}).getTime();`,
    "",
    "/** The same place in the order of the list, at another moment. */",
    `const movedTo = <T extends ${names.placeType}>(place: T, milliseconds: number): T & Pick<${names.recordType}, ${tsString(stamp)}> => ({`,
    "...place,",
    `${keyText(stamp)}: ${at("milliseconds")},`,
    "});",
    "",
    "/** The place of a record in the list's own order: its key, and when it was made. */",
    `const placeOf = (record: ${names.recordType}): ${names.placeType} => ({`,
    `${keyText(key)}: ${access("record", key)},`,
    `${keyText(stamp)}: ${access("record", stamp)},`,
    ...others.map(({ name, blank }) =>
      blank
        ? `...(${access("record", name)} === undefined || ${access("record", name)} === null ? {} : { ${keyText(name)}: ${access("record", name)} }),`
        : `${keyText(name)}: ${access("record", name)},`,
    ),
    "});",
    "",
    "/**",
    " * Where a connection begins: at the start of the list, or a little before the place",
    " * it was asked to go on from. Before, because a record made just before that place",
    " * may have become visible since. How much before is what a place sent with an event",
    " * allows for (`turnOf`), so going on from one repeats only what this connection",
    " * would have read again itself.",
    " */",
    `const followedFrom = (after: ${names.placeType} | undefined): Followed => {`,
    `const placed = after?.${stamp === access("x", stamp).slice(2) ? stamp : `[${tsString(stamp)}]`};`,
    `const done = placed === undefined || placed === null ? Number.NEGATIVE_INFINITY : stampOf({ ${keyText(stamp)}: placed }) - FOLLOW_LATE;`,
    `const from = after === undefined || placed === undefined || placed === null ? after : movedTo(after, done);`,
    "",
    "return {",
    "from,",
    "start: from,",
    "began: undefined,",
    "rest: undefined,",
    "done,",
    "lead: Number.NEGATIVE_INFINITY,",
    "sent: new Map(),",
    "current: false,",
    "};",
    "};",
    "",
    "/**",
    " * What one statement's records come to: the text to send, how many records are in",
    " * it, and where the connection has got to. `asked` is this process's clock before",
    " * the statement was sent, and `answered` after its records had come.",
    " *",
    " * The hard part is a record that turns up behind one already sent. A database",
    " * stamps a record when its transaction begins and shows it when that is done, so",
    " * the order records are stamped in is not the order they are seen in. So every pass",
    " * begins again a little before the end of the last, and reads what is there again.",
    " *",
    " * How far before is worked out and not assumed, since the two clocks need not",
    " * agree. A record is never stamped later than it is read, so the largest difference",
    " * between a stamp and the moment it was read here (`lead`) is the least the",
    " * database's clock can be ahead. From it follows a moment the database's clock had",
    " * certainly passed when the pass began, and `floor` is that less the longest a",
    " * write may take. Every record stamped before `floor` was there to be read by this",
    " * pass, so the next has no need to go back past it. A write that takes longer than",
    " * `FOLLOW_LATE` can be missed.",
    " *",
    " * A stamp still to come by this process's clock says nothing of the database's: it",
    " * may as well be a record that was dated next year. So it is left out of the lead",
    " * until its time has come, which is a moment later where the clocks differ by one.",
    " *",
    " * A record stamped before the floor is settled: it is sent once and forgotten, since",
    " * no pass comes to it again. One after it is remembered in `sent`. Many records can",
    " * carry one stamp, and then none of them is settled until the clock has moved on, so",
    " * a connection that has sent `FOLLOW_SENT` of those rests until it has. Reading on",
    " * would remember records without end, and closing would begin the same again.",
    " *",
    " * The place sent with a record is one `followedFrom` can go on from: `FOLLOW_LATE`",
    " * after the record's own where that is settled, and after the floor where it is not.",
    " */",
    "const turnOf = (",
    "state: Followed,",
    `records: readonly ${names.recordType}[],`,
    "clock: Readonly<{ asked: number; answered: number }>,",
    "): Readonly<{ state: Followed; text: string; fresh: number }> => {",
    "const full = records.length >= FOLLOW_PAGE;",
    "const began = state.began ?? clock.asked;",
    `const read = records.map((record) => ({ record, key: String(${access("record", key)}), stamp: stampOf(record) }));`,
    "const lead = read",
    ".map(({ stamp }) => stamp - clock.answered)",
    ".filter((ahead) => ahead <= 0)",
    ".reduce((most, ahead) => Math.max(most, ahead), state.lead);",
    "const floor = Math.max(state.done, Math.floor(began + lead) - FOLLOW_LATE);",
    "const fresh = read.filter(({ key, stamp }) => stamp >= state.done && state.sent.get(key) !== stamp);",
    "const here = new Set(read.map(({ key }) => key));",
    "const sent = new Map([",
    "// One that is settled is still kept until the pass has come to it: it is ahead,",
    "// and would be sent again when it is reached.",
    "...[...state.sent].filter(([key, stamp]) => stamp >= floor || (full && !here.has(key))),",
    "...fresh.filter(({ stamp }) => stamp >= floor).map(({ key, stamp }) => [key, stamp] as const),",
    "]);",
    "const laden = sent.size > (full ? Math.max(FOLLOW_SENT, state.sent.size) : FOLLOW_SENT);",
    "const last = records[records.length - 1];",
    "const reached = last === undefined ? state.from : placeOf(last);",
    "// Where the next pass starts: just before the floor, or where this one did when the",
    "// floor has not moved. A record it finds before the floor is passed over.",
    `const start = floor > state.done && reached !== undefined ? movedTo(reached, floor - 1) : state.start;`,
    "const current = state.current || !full;",
    "",
    "return {",
    "state:",
    "full && !laden",
    "? { ...state, from: reached, began, rest: undefined, lead, sent }",
    ": {",
    "from: start,",
    "start,",
    "began: undefined,",
    "rest: laden ? clock.answered + FOLLOW_LATE + FOLLOW_TURN : undefined,",
    "done: floor,",
    "lead,",
    "sent: new Map([...sent].filter(([, stamp]) => stamp >= floor)),",
    "current,",
    "},",
    "text: [",
    "...fresh.map(({ record, stamp }) => {",
    "const place = cursorOf(undefined, movedTo(record, (stamp < floor ? stamp : floor - 1) + FOLLOW_LATE));",
    "",
    "return `id: ${place}\\ndata: ${JSON.stringify(record)}\\n\\n`;",
    "}),",
    "...(current && !state.current ? [`event: current\\ndata: {}\\n\\n`] : []),",
    '].join(""),',
    "fresh: fresh.length,",
    "};",
    "};",
    "",
  ];
};

/** What a process does for its followers whatever they follow: the time, the gate, the refusals. */
const attending = (names: ServerNames, guarded: boolean): readonly string[] => [
  "/** What the events are sent with: never stored, and never held back to be sent together. */",
  "export const EVENT_HEADERS = {",
  `"Content-Type": "${EVENTS_MEDIA_TYPE}; charset=utf-8",`,
  `"Cache-Control": "no-store",`,
  `"X-Accel-Buffering": "no",`,
  "} as const;",
  "",
  `// How many may follow this list in one process${guarded ? ", and how many of those one caller" : ""}.`,
  `const FOLLOW_OPEN = ${FOLLOW.open};`,
  ...(guarded ? [`const FOLLOW_EACH = ${FOLLOW.each};`] : []),
  "",
  ...(guarded
    ? [
        `const TOO_MANY: ${names.followAnswerType} = { status: 429, body: { error: "too_many" }, retryAfter: ${FOLLOW.retryAfter} };`,
      ]
    : []),
  `const BUSY: ${names.followAnswerType} = { status: 503, body: { error: "busy" }, retryAfter: ${FOLLOW.retryAfter} };`,
  "",
  "/** A pause that ends when its time is up or its signal is aborted, and leaves nothing behind. */",
  "const pause = (milliseconds: number, signal: AbortSignal): Promise<void> =>",
  "new Promise((resolve) => {",
  "const done = (): void => {",
  "clearTimeout(timer);",
  `signal.removeEventListener("abort", done);`,
  "resolve();",
  "};",
  "const timer = setTimeout(done, signal.aborted ? 0 : milliseconds);",
  "",
  `signal.addEventListener("abort", done);`,
  "});",
  "",
  "/** This process's clock: when it started, and how long ago that was. It never goes back. */",
  "const elapsed = (): number => performance.timeOrigin + performance.now();",
  "",
  ...gateFunction,
  ...(guarded
    ? [
        "/** Whose a connection is: the name and who vouched for it, or nobody's. */",
        `const whoseIs = (caller: ${CALLER_TYPE}): string | undefined =>`,
        `caller.kind === "identified" ? JSON.stringify([caller.issuer ?? null, caller.subject]) : undefined;`,
        "",
      ]
    : []),
];

/**
 * The handler. `reads` is whether a list is put on record (`onRecord` of
 * `list`): each batch then is, before it is sent. It makes its own entries and
 * does not go through `recorded`, which reads one off an answer: here the
 * answer goes on after it was given.
 */
const following = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  kept: Kept | undefined,
  reads: boolean,
): readonly string[] => {
  const guarded = guard !== undefined;
  const named = guarded && namesCaller(kept).list;
  const asked = asksWho(kept).list;
  const filtered = narrowsList(resource);
  const caller = guarded ? "caller, " : "";
  const refused = (answer: string): string =>
    reads ? `return refused(${caller}${answer});` : `return ${answer};`;

  return [
    "/**",
    " * Follows the list: the records it holds, and then each new one, until whoever",
    " * asked hangs up or this closes it.",
    " *",
    " * The first statement is asked before this answers, so whatever is wrong is still",
    " * an ordinary answer. After that each turn is asked for by the reader, one at a",
    " * time: a reader that stops reading is a database that is not asked.",
    ...(guarded
      ? [
          " *",
          " * Every turn finds out again who is calling and whether they may, before it asks",
          ` * the repository${asked ? ", as them," : ""} for what is new. Nothing read in one turn is sent in another.`,
          " * A caller who may no longer is closed on without a word, and told why when they",
          " * ask again.",
        ]
      : []),
    ...(reads
      ? [
          " *",
          " * Each batch is put on record before it is sent, as a list of so many records",
          " * under the one request. If it cannot be, it is not sent, and the connection is",
          " * cut.",
        ]
      : []),
    " */",
    `const followed = (repository: ${names.repositoryType}, ${reads ? `audit: ${AUDIT_TYPE} | undefined, ` : ""}given: ${FOLLOWING_TYPE}): ${names.handlersType}["follow"] => {`,
    "const { leaving, wait = pause, now = elapsed } = given;",
    `const gate = given.gate ?? atMost(${FOLLOW.atOnce});`,
    `// The connections open, ${guarded ? "each with whose it is" : "each by what closes it"}. They come and go, so this changes.`,
    guarded
      ? "const open = new Map<AbortController, string | undefined>();"
      : "const open = new Set<AbortController>();",
    "",
    `return async (${[...(guarded ? ["who"] : []), "url", "arrived"].join(", ")}) => {`,
    ...(reads
      ? [
          `const recorded = async (${guarded ? `caller: ${CALLER_TYPE}, ` : ""}status: number, returned?: number): Promise<void> => {`,
          "await audit?.({",
          `resource: ${tsString(resource.slug)},`,
          `operation: "list",`,
          ...(guarded ? ["caller,"] : []),
          "status,",
          "...(returned === undefined ? {} : { returned }),",
          "...arrived,",
          "});",
          "};",
          `const refused = async (${guarded ? `caller: ${CALLER_TYPE}, ` : ""}answer: ${names.followAnswerType}): Promise<${names.followAnswerType}> => {`,
          `await recorded(${caller}answer.status);`,
          "",
          "return answer;",
          "};",
        ]
      : []),
    ...(guarded
      ? [
          ...(reads
            ? [
                "const caller = await who().catch(async (failure: unknown) => {",
                `await audit?.(unidentified("list", undefined, arrived));`,
                "",
                "throw failure;",
                "});",
              ]
            : ["const caller = await who();"]),
          "const denied = refusal(caller, MAY.list);",
          "",
          `if (denied !== undefined) ${refused("denied")}`,
          ...(named
            ? [
                "",
                "const subject = subjectOf(caller);",
                "",
                `if (subject === undefined) ${refused("FORBIDDEN")}`,
              ]
            : []),
          "",
        ]
      : []),
    "const query = new URLSearchParams(`&${queryOf(url)}`);",
    filtered
      ? "const { filter, issues: unread } = narrowed(query);"
      : "const unread = unanswerable(query);",
    "const { after, issues: unplaced } = afterOf(query, undefined);",
    "const issues = [",
    "...unread,",
    "// What says which page of a list, or in what order. This is no page of it.",
    `...[${UNFOLLOWED_PARAMETERS.map((name) => tsString(name)).join(", ")}]`,
    ".filter((name) => query.has(name))",
    `.map((path) => ({ path, message: ${tsString(NOT_FOLLOWED)} })),`,
    "...unplaced,",
    "];",
    "",
    `if (issues.length > 0) ${refused("rejected(issues)")}`,
    "",
    ...(guarded
      ? [
          "const whose = whoseIs(caller);",
          "",
          "// Nobody in particular has no number of their own, and shares the process's.",
          `if (whose !== undefined && [...open.values()].filter((other) => other === whose).length >= FOLLOW_EACH) ${refused("TOO_MANY")}`,
        ]
      : []),
    `if (open.size >= FOLLOW_OPEN) ${refused("BUSY")}`,
    "",
    "// What ends this connection, however it ends: its place is given up, and its",
    "// waiting is over. Taken before anything is waited for, so that two requests at",
    "// once cannot both have the last place.",
    "const stop = new AbortController();",
    "",
    guarded ? "open.set(stop, whose);" : "open.add(stop);",
    `stop.signal.addEventListener("abort", () => open.delete(stop));`,
    "",
    "// Where this connection has got to. Moved on by each turn, and by nothing else.",
    "const held = { state: followedFrom(after) };",
    `const turn = async (${asked ? "subject: string" : ""}): Promise<Readonly<{ text: string; fresh: number }>> => {`,
    "const { from } = held.state;",
    "// Read before the gate and not after it: whatever is there by now, a statement",
    "// that has yet to be sent will find.",
    "const asked = now();",
    "const records = await gate(() =>",
    `repository.follow(${asked ? "subject, " : ""}{ limit: FOLLOW_PAGE, ...(from === undefined ? {} : { after: from })${filtered ? ", filter" : ""} }),`,
    ");",
    "const { state, text, fresh } = turnOf(held.state, records, { asked, answered: now() });",
    "",
    "held.state = state;",
    "",
    "return { text, fresh };",
    "};",
    "const letGo = (failure: unknown): never => {",
    "stop.abort();",
    "",
    "throw failure;",
    "};",
    ...(reads
      ? [
          `const first = await turn(${asked ? "subject" : ""})`,
          ".catch(async (failure: unknown) => {",
          `await recorded(${caller}500);`,
          "",
          "throw failure;",
          "})",
          ".catch(letGo);",
          "",
          `await recorded(${caller}200, first.fresh).catch(letGo);`,
        ]
      : [`const first = await turn(${asked ? "subject" : ""}).catch(letGo);`]),
    "",
    "const encoder = new TextEncoder();",
    "const close = (controller: ReadableStreamDefaultController<Uint8Array>): void => {",
    "if (stop.signal.aborted) return;",
    "",
    "stop.abort();",
    "controller.close();",
    "};",
    "",
    "return {",
    "status: 200,",
    "events: new ReadableStream<Uint8Array>(",
    "{",
    "start: (controller) => {",
    "controller.enqueue(encoder.encode(`: open\\n\\n${first.text}`));",
    "// A time of its own, and not the turns': a reader that has stopped reading",
    "// asks for none. Less up to a minute, so that connections opened together",
    "// do not all come back together.",
    "void wait(FOLLOW_LIFE - Math.floor(Math.random() * 60_000), stop.signal).then(() => close(controller));",
    `leaving?.addEventListener("abort", () => close(controller), { signal: stop.signal });`,
    "",
    "if (leaving?.aborted === true) close(controller);",
    "},",
    "pull: async (controller) => {",
    "try {",
    "// Not in the middle of a pass: there is more to read already.",
    "if (held.state.began === undefined) await wait(FOLLOW_TURN, stop.signal);",
    "if (stop.signal.aborted) return;",
    "",
    ...(guarded
      ? [
          "const caller = await who();",
          "",
          "if (stop.signal.aborted) return;",
          ...(named ? ["", "const subject = subjectOf(caller);", ""] : []),
          "// They may no longer, or are somebody else by now.",
          `if (refusal(caller, MAY.list) !== undefined || ${named ? "subject === undefined || " : ""}whoseIs(caller) !== whose) return close(controller);`,
          "",
        ]
      : []),
    "const { rest } = held.state;",
    `const { text${reads ? ", fresh" : ""} } = rest !== undefined && now() < rest ? { text: ""${reads ? ", fresh: 0" : ""} } : await turn(${asked ? "subject" : ""});`,
    "",
    ...(reads
      ? ["if (stop.signal.aborted) return;", `if (fresh > 0) await recorded(${caller}200, fresh);`]
      : []),
    "if (stop.signal.aborted) return;",
    "",
    "// Something every turn, so that whatever is between the two can tell a list",
    "// with nothing new from a connection that is gone.",
    'controller.enqueue(encoder.encode(text === "" ? ":\\n\\n" : text));',
    "} catch (failure) {",
    "if (stop.signal.aborted) return;",
    "",
    "stop.abort();",
    "// Said here because no framework says it: the answer was given long ago.",
    `console.error(\`Request \${arrived.request}: a followed list of ${nounOf({ name: resource.plural })} was cut off.\`, failure);`,
    "controller.error(failure);",
    "}",
    "},",
    "cancel: () => stop.abort(),",
    "},",
    "// Nothing is read before it is asked for.",
    "{ highWaterMark: 0 },",
    "),",
    "};",
    "};",
    "};",
    "",
  ];
};

/** Everything a followed resource's handlers module has besides, in the order it is declared. */
export const followHelpers = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  kept: Kept | undefined,
  audited: Audited | undefined,
): readonly string[] => [
  ...turning(resource, names),
  ...attending(names, guard !== undefined),
  ...following(resource, names, guard, kept, audited === "reads-and-writes"),
];
