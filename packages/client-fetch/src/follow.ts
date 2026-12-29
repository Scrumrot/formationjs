import type { ClientAdapterInput } from "@formationjs/server-kit";
import type { Resource } from "@formationjs/resource";
import { CHANGES_ALL, CHANGES_PARAMETER, changeField } from "@formationjs/resource";
import { EVENTS_MEDIA_TYPE, FOLLOW, follows, tellsChanges } from "@formationjs/server-kit";
import { tsString } from "@formationjs/core";

/**
 * `follow`: the list read as events, on one connection.
 *
 * Read with `fetch` and not with the platform's `EventSource`, which cannot
 * send a header, and so cannot say who is calling; which does not say why it
 * was refused; and which connects again by itself, from a place of its own
 * choosing. One call here is one connection, and whoever called decides what
 * follows it. The reply says what they need for that: how it ended, and the
 * place to go on from.
 *
 * Beside `emit-client.ts` and not in it, because nothing of it is in the
 * client of a resource that is not followed.
 */

export type FollowNames = Readonly<{
  /** What a follower is told, one at a time. */
  eventType: string;
  /** How a connection ended, or why there was none. */
  replyType: string;
  wireType: string;
  failureType: string;
  /** What the client is made with, which holds the pause. */
  optionsType: string;
}>;

/**
 * Whether the client can follow the list: formation's own routes, of a
 * resource that is followed. An API that is not its has said nothing of it.
 */
export const followsList = ({ resource, routes }: ClientAdapterInput): boolean =>
  routes === undefined && follows(resource);

/** Whether it can ask to be told of changes too: where the records say when they were last changed. */
export const followsChanges = (input: ClientAdapterInput): boolean =>
  followsList(input) && tellsChanges(input.resource);

/** What a query of `follow` says of changes, as a property of it. */
export const CHANGES_ASKED = `${CHANGES_PARAMETER}?: ${CHANGES_ALL} | string`;

/**
 * How much text of an event that has not ended is kept, in characters. An
 * event is one record, and a record came in a body the routes hold to a
 * megabyte, so this is reached only by something that is not these routes.
 */
const MOST_HELD = 16_777_216;

/**
 * The pause a client is given, as its options declare it. In those of a followed
 * resource alone. `goesOn` is whether the client has `followOn` too (`follow-on.ts`).
 */
export const followOption = (goesOn: boolean): readonly string[] => [
  "  /**",
  "   * How `follow` measures how long it has read nothing: a pause that ends early when",
  ...(goesOn
    ? [
        "   * its signal is aborted. And how `followOn` waits before it tries again. Default: a",
        "   * timer. A test passes its own, and does not sleep.",
      ]
    : ["   * its signal is aborted. Default: a timer. A test passes its own, and does not sleep."]),
  "   */",
  "  wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;",
];

/** What a follower is told, and how a connection ends. `others` is what the routes answer instead of one. */
export const followTypes = (
  names: FollowNames,
  others: readonly string[],
  // Whether a change is told as well, to a caller that asks.
  changes: boolean,
): readonly string[] => [
  "/**",
  " * What following the list tells: a record, with the place to go on from after it;",
  " * and once a connection, that every record the list had has been told and what",
  " * follows is new.",
  ...(changes
    ? [
        ` * Where it was asked for changes (\`${CHANGES_PARAMETER}\`), also a record that was changed, as it`,
        " * is now. It can be one that was not told before: one that became the caller's, or",
        " * came to answer the filter. So keep records by key, and put this one there.",
      ]
    : []),
  " */",
  `export type ${names.eventType} =`,
  `  | Readonly<{ kind: "record"; record: ${names.wireType}; after: string }>`,
  ...(changes
    ? [`  | Readonly<{ kind: "changed"; record: ${names.wireType}; after: string }>`]
    : []),
  `  | Readonly<{ kind: "current" }>;`,
  "",
  "/**",
  " * How following the list ended. `ended` is the service closing the connection in",
  " * order, as it does every quarter of an hour: call again at once. `cut` is the",
  ` * connection failing, or saying nothing for ${FOLLOW.silence / 1000} seconds, and \`busy\` the service`,
  " * having no room for another: call again after a pause, of `retryAfter` seconds",
  " * where there is one. `stopped` is the signal that was passed in. `after` is the",
  " * place to go on from, and is left out where nothing was told and none was given.",
  " */",
  `export type ${names.replyType} =`,
  `  | Readonly<{ kind: "ended"; after?: string }>`,
  `  | Readonly<{ kind: "cut"; after?: string }>`,
  `  | Readonly<{ kind: "stopped"; after?: string }>`,
  `  | Readonly<{ kind: "busy"; retryAfter: number }>`,
  ...others.map((type) => `  | ${type}`),
  `  | ${names.failureType};`,
  "",
];

/**
 * The method, as the client's type declares it.
 *
 * `woken` is whether a record the answering process stored ends the wait of
 * whoever follows (`tells` in the server kit). Only then is a record said to
 * come sooner than a turn: a list that keeps to its turn was once said to send
 * one "at once" too, and whoever wrote a page against it waited two seconds for
 * what the comment had promised.
 */
export const followMember = (
  names: FollowNames,
  filterType: string | undefined,
  woken: boolean,
  // The resource, for how it tells a change: by which of its stamps.
  resource: Resource,
  // Whether the client has `followOn` too, to send whoever wants more than one connection to.
  goesOn: boolean,
): string =>
  [
    "/**",
    "   * Follows the list: `onEvent` is called with each record it has, oldest first,",
    "   * once with `current` when there are no more, and then with each new one,",
    ...(woken
      ? [
          "   * usually within about two seconds of its being stored, and within about a tenth",
          "   * of a second where the process that answers is the one that stored it.",
        ]
      : ["   * usually within about two seconds of its being stored."]),
    "   * One call is one connection, and this resolves when it is over. Passed to",
    ...(goesOn
      ? [
          "   * `follow` again, the `after` it ended with goes on from there. A program that",
          "   * follows for as long as it runs calls `followOn`, which does that.",
        ]
      : ["   * `follow` again, the `after` it ended with goes on from there."]),
    "   *",
    ...(changeField(resource) === undefined
      ? [
          "   * New records only. A record that was changed or deleted, or is no longer the",
          "   * caller's, is not told: read the list again for those. On one connection a",
          "   * record is told once. After another is made it can be told again, so keep",
          "   * records by key.",
        ]
      : [
          `   * New records only, unless \`${CHANGES_PARAMETER}\` asks for more. With \`${CHANGES_ALL}\` a record that is`,
          "   * changed is told too, as `changed`, with the record as it is by then: several",
          "   * changes made at once are told as one. With a time in its place, only what was",
          "   * made or changed since is told, and not what the list had before: for somebody",
          "   * who has read the list, and then the `updatedAt` of the last record changed in it.".replace(
            "updatedAt",
            changeField(resource)?.name ?? "",
          ),
          "   * It is for a first connection, and is refused beside `after`: go on with",
          `   * \`${CHANGES_ALL}\` and the \`after\` the first ended with.`,
          "   *",
          "   * A record that was deleted, is no longer the caller's, or no longer answers the",
          "   * filter is not told: read the list again for those. On one connection a record",
          "   * is told once as new, and each change of it once. After another is made either",
          "   * can be told again, so keep records by key.",
        ]),
    "   *",
    "   * `onEvent` is waited for before the next is told, and `after` moves on only",
    "   * once it is done. If it throws, the connection is closed and this rejects with",
    "   * what was thrown, which is the only way it does.",
    "   */",
    "follow: (",
    `query: Readonly<{ after?: string${filterType === undefined ? "" : `; filter?: ${filterType}`}${changeField(resource) === undefined ? "" : `; ${CHANGES_ASKED}`} }>,`,
    `onEvent: (event: ${names.eventType}) => void | Promise<void>,`,
    "signal?: AbortSignal,",
    `) => Promise<${names.replyType}>;`,
  ].join("\n");

/** What `follow` is written with, each under its name (`reached` in `emit-client.ts`). */
export const followReaders = (
  names: FollowNames,
  changes: boolean,
): readonly Readonly<{ name: string; lines: readonly string[] }>[] => [
  {
    name: "isEvents",
    lines: [
      "/**",
      " * Whether a response is events, by its type alone: a service that does not know of",
      " * following answers the page it always has, with a 200.",
      " */",
      "const isEvents = (response: Response): boolean =>",
      `((response.headers.get("content-type") ?? "").split(";")[0] ?? "").trim().toLowerCase() === ${tsString(EVENTS_MEDIA_TYPE)};`,
      "",
    ],
  },
  {
    name: "parsed",
    lines: [
      "/** JSON out of a text, or `UNDECODED` where it is none. */",
      "const parsed = (text: string): unknown => {",
      "try {",
      "return JSON.parse(text) as unknown;",
      "} catch {",
      "return UNDECODED;",
      "}",
      "};",
      "",
    ],
  },
  {
    name: "retryIn",
    lines: [
      "/**",
      " * How long to wait before asking to follow again, in seconds, out of the refusal of",
      " * one more connection; or `UNDECODED` where the refusal is not these routes' own.",
      ` * ${FOLLOW.retryAfter}, which is what they say, where the header cannot be read: a page on another`,
      " * origin is not shown it.",
      " */",
      "const retryIn = async (response: Response): Promise<number | typeof UNDECODED> => {",
      "const value = await decode(response);",
      `const sent = response.headers.get("retry-after") ?? "";`,
      "",
      `return !isObject(value) || (value["error"] !== "too_many" && value["error"] !== "busy")`,
      "? UNDECODED",
      `: /^[0-9]{1,6}$/.test(sent) ? Number(sent) : ${FOLLOW.retryAfter};`,
      "};",
      "",
    ],
  },
  {
    name: "eventIn",
    lines: [
      "/**",
      " * The event a run of lines is, or none, or `UNDECODED` where it says it is a record",
      " * and is not. A line that starts with a colon is a comment, which has no name and so",
      " * is no part of one; the service sends them so that the connection is seen to be",
      " * alive. An event of a kind that is not known here is passed over.",
      " */",
      `const eventIn = (block: string): readonly (${names.eventType} | typeof UNDECODED)[] => {`,
      'const lines = block.split("\\n").map((line) => {',
      `const colon = line.indexOf(":");`,
      "",
      "return colon === -1",
      `? { name: line, value: "" }`,
      `: { name: line.slice(0, colon), value: line.slice(colon + 1).replace(/^ /, "") };`,
      "});",
      "const valuesOf = (name: string): readonly string[] =>",
      "lines.filter((line) => line.name === name).map(({ value }) => value);",
      `const kind = valuesOf("event").slice(-1)[0] ?? "message";`,
      `const data = valuesOf("data");`,
      "",
      `if (data.length === 0 || (kind !== "message" && kind !== "current"${changes ? ` && kind !== "changed"` : ""})) return [];`,
      `if (kind === "current") return [{ kind }];`,
      "",
      `const record = parsed(data.join("\\n"));`,
      `const after = valuesOf("id").slice(-1)[0] ?? "";`,
      "",
      `return isObject(record) && after !== ""`,
      `? [{ kind: ${changes ? `kind === "changed" ? kind : "record"` : `"record"`}, record: typed<${names.wireType}>(record), after }]`,
      ": [UNDECODED];",
      "};",
      "",
    ],
  },
  {
    name: "eventsIn",
    lines: [
      "/**",
      " * The events that have ended in a text, and what is left of it: an event ends at an",
      " * empty line. A line ends at LF, at CR LF or at CR. The routes end one at LF, and",
      " * whatever is on the way may have written the lines again.",
      " */",
      "const eventsIn = (",
      "text: string,",
      "): Readonly<{",
      `events: readonly (${names.eventType} | typeof UNDECODED)[];`,
      "held: string;",
      "}> => {",
      "// The LF that belongs to a CR at the very end may still be on its way.",
      `const half = text.endsWith("\\r") ? "\\r" : "";`,
      `const blocks = text.slice(0, text.length - half.length).replace(/\\r\\n?/g, "\\n").split("\\n\\n");`,
      "",
      "return {",
      "events: blocks.slice(0, -1).flatMap(eventIn),",
      `held: \`\${blocks[blocks.length - 1] ?? ""}\${half}\`,`,
      "};",
      "};",
      "",
    ],
  },
  {
    name: "MOST_HELD",
    lines: [
      "// How many characters are kept of an event that has not ended. No record of these",
      "// routes is that long, so what is sending it is something else.",
      `const MOST_HELD = ${MOST_HELD.toLocaleString("en-US").replaceAll(",", "_")};`,
      "",
    ],
  },
  {
    name: "pause",
    lines: [
      "/** A pause that ends when its time is up or its signal is aborted, and leaves nothing behind. */",
      "const pause = (milliseconds: number, signal: AbortSignal): Promise<void> =>",
      "new Promise((resolve) => {",
      "const done = (): void => {",
      "clearTimeout(timer);",
      `signal.removeEventListener("abort", done);`,
      "resolve();",
      "};",
      "const timer = setTimeout(done, milliseconds);",
      "",
      `signal.addEventListener("abort", done);`,
      "});",
      "",
    ],
  },
  {
    name: "FOLLOW_SILENCE",
    lines: [
      "// How long nothing is read, in milliseconds, before the connection is taken for",
      `// dead. The service writes something every ${FOLLOW.turn / 1000} seconds, if only a comment, while`,
      "// its process keeps up. Behind a proxy that lost the service and says nothing of",
      "// it, no more ever comes, and that is all there is to tell it from a list with",
      "// nothing new.",
      "//",
      `// A process asks ${FOLLOW.atOnce} statements at a time for all its streams. With many streams and`,
      "// slow statements a turn comes round every streams times statement time over",
      `// ${FOLLOW.atOnce}, which has to stay well under this: ${FOLLOW.open} streams at 40 milliseconds are ${(FOLLOW.open * 40) / FOLLOW.atOnce / 1000} seconds,`,
      `// and at 400 milliseconds are all ${(FOLLOW.open * 400) / FOLLOW.atOnce / 1000}.`,
      `const FOLLOW_SILENCE = ${FOLLOW.silence.toLocaleString("en-US").replaceAll(",", "_")};`,
      "",
    ],
  },
  {
    name: "followedIn",
    lines: [
      "/**",
      " * Reads a followed list to its end, telling each event as it comes.",
      " *",
      " * A turn for each piece that arrives, and none of them waiting on the next, which",
      " * would hold every one of them until the connection was over. Nothing more is read",
      " * until what was told has been dealt with, so whoever is slow is sent no more than",
      " * they can take.",
      " *",
      " * A read that brings nothing for `FOLLOW_SILENCE` ends it as a cut connection does.",
      " * Only reading is timed, and not what `onEvent` takes over an event: that is the",
      " * caller's own, and the service is not asked for more meanwhile.",
      " */",
      "const followedIn = (",
      "response: Response,",
      `reader: ReadableStreamDefaultReader<Uint8Array>,`,
      "begun: string | undefined,",
      `onEvent: (event: ${names.eventType}) => void | Promise<void>,`,
      "stopped: () => boolean,",
      `wait: NonNullable<${names.optionsType}["wait"]>,`,
      `): Promise<${names.replyType}> =>`,
      "new Promise((resolve, reject) => {",
      "const decoder = new TextDecoder();",
      "const turn = async (held: string, after: string | undefined): Promise<void> => {",
      "const heard = new AbortController();",
      "const chunk = await Promise.race([",
      "reader.read().then(",
      "({ done, value }) =>",
      `done ? ({ kind: "ended" } as const) : ({ kind: "text", text: decoder.decode(value, { stream: true }) } as const),`,
      `() => ({ kind: "cut" }) as const,`,
      "),",
      `wait(FOLLOW_SILENCE, heard.signal).then(() => ({ kind: "cut" }) as const),`,
      "]);",
      "",
      "heard.abort();",
      "",
      `if (stopped() || chunk.kind !== "text") {`,
      `const kind = stopped() || chunk.kind === "text" ? "stopped" : chunk.kind;`,
      "",
      "return resolve(after === undefined ? { kind } : { kind, after });",
      "}",
      "",
      "const { events, held: rest } = eventsIn(`${held}${chunk.text}`);",
      "const told = await events.reduce(",
      "(before, event) =>",
      "before.then(async (state) => {",
      "if (state.unread || stopped()) return state;",
      "if (event === UNDECODED) return { ...state, unread: true };",
      "",
      "await onEvent(event);",
      "",
      changes
        ? `return event.kind === "current" ? state : { ...state, after: event.after };`
        : `return event.kind === "record" ? { ...state, after: event.after } : state;`,
      "}),",
      "Promise.resolve({ after, unread: false }),",
      ");",
      "",
      "if (told.unread || rest.length > MOST_HELD) return resolve(unexpected(response));",
      "",
      "void turn(rest, told.after).catch(reject);",
      "};",
      "",
      `void turn("", begun).catch(reject);`,
      "});",
      "",
    ],
  },
];

/** The method itself. `refused` is what turns the routes' other answers into replies. */
export const followMethod = (refused: readonly string[]): readonly string[] => [
  "follow: async (query, onEvent, signal) => {",
  "const stopped = (): boolean => signal?.aborted === true;",
  `const reply = await call(() => listed(query), "GET", undefined, undefined, ${tsString(EVENTS_MEDIA_TYPE)}, signal);`,
  "",
  "// Nothing was told, so the place is the one it was asked to go on from. An answer",
  "// that came all the same is let go of: a `fetch` of the caller's own may not look",
  "// at the signal.",
  "if (stopped()) {",
  `if (reply.kind === "answered") void reply.response.body?.cancel().catch(() => undefined);`,
  "",
  `return query.after === undefined ? { kind: "stopped" } : { kind: "stopped", after: query.after };`,
  "}",
  `if (reply.kind === "unreachable") return reply;`,
  ...refused,
  "if (reply.response.status === 429 || reply.response.status === 503) {",
  "const retryAfter = await retryIn(reply.response);",
  "",
  `return retryAfter === UNDECODED ? unexpected(reply.response) : { kind: "busy", retryAfter };`,
  "}",
  "if (reply.response.status !== 200) return unexpected(reply.response);",
  "",
  "const reader = reply.response.body?.getReader();",
  "// Hangs up, whether or not there is anything left to hang up on.",
  "const letGo = (): void => void reader?.cancel().catch(() => undefined);",
  "",
  `signal?.addEventListener("abort", letGo);`,
  "",
  "try {",
  "return reader === undefined || !isEvents(reply.response)",
  "? unexpected(reply.response)",
  ": await followedIn(reply.response, reader, query.after, onEvent, stopped, options.wait ?? pause);",
  "} finally {",
  `signal?.removeEventListener("abort", letGo);`,
  "letGo();",
  "}",
  "},",
];
