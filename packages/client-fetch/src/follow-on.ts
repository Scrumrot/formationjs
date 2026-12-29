import type { Resource } from "@formationjs/resource";
import { changeField, ownOrderFields, rangeFields } from "@formationjs/resource";
import type { ClientAdapterInput } from "@formationjs/server-kit";
import { FOLLOW, access, keyText } from "@formationjs/server-kit";
import { tsString } from "@formationjs/core";

import { followsList } from "./follow.js";
import type { FollowNames } from "./follow.js";

/**
 * `followOn`: the list followed for as long as a program runs, over as many
 * connections as that takes.
 *
 * `follow` is one connection, and what comes after it was left to whoever
 * called. A page has the generated hook for that. A script had nothing, wrote
 * the loop itself, and answered one message twice: a connection that goes on
 * from where the last one ended tells some records again. So the loop is here,
 * where a program can call it.
 *
 * It decides what the hook decides (`framework-react/src/follow.ts`), but for
 * three things, each because a program is not a page.
 *
 * - **It goes on at once after a connection that was closed in order**, where
 *   the hook waits a second. Not a second time running where nothing new was
 *   told in between: something that closes every connection as it opens would
 *   be asked as fast as it can answer.
 * - **What it remembers is let go of while a connection is open** and not only
 *   between two, so that a list of a million read from its start is not a
 *   million keys.
 * - **A place the service refuses ends it**, as every other `invalid` does. The
 *   hook begins again without the place, for a tab that was open while the
 *   service was changed. That needs to know what was told since some moment,
 *   which is not known once keys are let go of while there is still more to
 *   read, and guessing would tell a program a record twice.
 */

export type FollowOnNames = FollowNames &
  Readonly<{
    clientType: string;
    /** What makes the client, which `followOn` makes one more of to hang up with. */
    factory: string;
    filterType: string;
    /** What `followOn` tells, and what it comes back with. */
    onEventType: string;
    onReplyType: string;
  }>;

/** How many of the newest records are asked for, to know where "now" is. The hook's number. */
const NEWEST = 20;

/** The stamp the list is in the order of, and the filter's member that asks since when. */
const sinceField = (
  resource: Resource,
): Readonly<{ stamp: string; from: string | undefined }> | undefined => {
  const stamp = ownOrderFields(resource)[0]?.name;

  return stamp === undefined
    ? undefined
    : { stamp, from: rangeFields(resource).find(({ name }) => name === stamp)?.from };
};

/**
 * Whether the client has it: wherever the list is followed and can be asked for
 * from a moment on. That is by `changes`, or by a range of the stamp, which a
 * list has unless a field of its own took the parameter's name.
 */
export const followsOn = (input: ClientAdapterInput): boolean =>
  followsList(input) &&
  (changeField(input.resource) !== undefined || sinceField(input.resource)?.from !== undefined);

/** What it tells and what it comes back with. `others` is what the routes refuse a follower with. */
export const followOnTypes = (
  names: FollowOnNames,
  others: readonly string[],
  changes: boolean,
): readonly string[] => [
  "/**",
  " * What `followOn` tells: what `follow` does, but for `current`, which a connection",
  " * says of itself.",
  " */",
  `export type ${names.onEventType} =`,
  `  | Readonly<{ kind: "record"; record: ${names.wireType}; after: string }>`,
  ...(changes
    ? [`  | Readonly<{ kind: "changed"; record: ${names.wireType}; after: string }>`]
    : []),
  ";",
  "",
  "/**",
  " * Why `followOn` is over: the signal that was passed in, or an answer that trying",
  " * again would not better. `unexpected` is one that is not these routes' own, a page",
  " * to sign in on for example. One that says a service failed is tried again.",
  " */",
  `export type ${names.onReplyType} =`,
  `  | Readonly<{ kind: "stopped" }>`,
  ...others.map((type) => `  | ${type}`),
  `  | Readonly<{ kind: "unexpected"; status: number }>;`,
  "",
];

/** What it is asked with, as its type is written wherever it is taken. */
const asked = (names: FollowOnNames): string =>
  `Readonly<{ filter?: ${names.filterType}; from?: "now" | "start" | string }>`;

/** The method, as the client's type declares it. */
export const followOnMember = (names: FollowOnNames, changes: boolean): string =>
  [
    "/**",
    "   * Follows the list for as long as the program runs: `follow`, called again each",
    "   * time a connection is over, from the place it got to. It resolves when `signal`",
    "   * is aborted, or with an answer that trying again would not better.",
    "   *",
    changes
      ? "   * `onEvent` is told each new record, and each one that is changed, as it is by then."
      : "   * `onEvent` is told each new record.",
    "   * Each state of a record is told once, also where a connection tells it again. It is",
    "   * waited for before the next is told. If it throws, this is over and rejects with",
    "   * what was thrown, so catch there what should not end it.",
    "   *",
    changes
      ? "   * `from` is where to begin. `now`, unless it is said: only what is made or changed"
      : "   * `from` is where to begin. `now`, unless it is said: only what is made",
    "   * from here on. `start`: every record the list has first, oldest first. Or a date and",
    `   * time in UTC (\`2030-01-21T09:30:00Z\`): what was made ${changes ? "or changed " : ""}since.`,
    "   *",
    "   * After a connection that was closed in order it goes on at once. After one that was",
    "   * cut, a service that cannot be reached or one that failed, it waits a second, then",
    "   * two, and up to thirty, and after `busy` as long as the service says. It says",
    "   * nothing of that. A `headers` that throws is tried again in the same way, as is a",
    "   * wrong `url`. `headers` is called for each connection, which is where to renew a token.",
    "   *",
    "   * What was told is remembered while this runs and no longer, and only the newest of it:",
    "   * more than a connection can tell again.",
    "   */",
    "followOn: (",
    `query: ${asked(names)},`,
    `onEvent: (event: ${names.onEventType}) => void | Promise<void>,`,
    "signal?: AbortSignal,",
    `) => Promise<${names.onReplyType}>;`,
  ].join("\n");

const number = (value: number): string => value.toLocaleString("en-US").replaceAll(",", "_");

/** What `followOn` is written with, each under its name (`reached` in `emit-client.ts`). */
export const followOnReaders = (
  input: ClientAdapterInput,
  names: FollowOnNames,
  refusals: readonly string[],
): readonly Readonly<{ name: string; lines: readonly string[] }>[] => {
  const { resource } = input;
  const since = sinceField(resource);

  if (since === undefined) return [];

  const change = changeField(resource)?.name;
  // A text for a list that can tell of a change, and the one for every other.
  const either = (
    changing: (field: string) => readonly string[],
    plain: readonly string[],
  ): readonly string[] => (change === undefined ? plain : changing(change));
  const recorded = (name: string): string => access("event.record", name);

  return [
    {
      name: "FOLLOW_NEWEST",
      lines: [
        "// How many of the newest records are asked for, to know what there is already.",
        `const FOLLOW_NEWEST = ${NEWEST};`,
        "",
      ],
    },
    {
      name: "FOLLOW_LATE",
      lines: [
        "// How long a record may take to be seen after the moment it is stamped with, in",
        "// milliseconds: how far back the routes read, and so how far this does.",
        `const FOLLOW_LATE = ${number(FOLLOW.late)};`,
        "",
      ],
    },
    {
      name: "FOLLOW_KEPT",
      lines: [
        "// How many of the newest that were told are remembered. Twice what a connection of",
        "// the service remembers having sent, which bounds how many the next can tell again.",
        `const FOLLOW_KEPT = ${number(FOLLOW.sent * 2)};`,
        "",
      ],
    },
    {
      name: "FOLLOW_SHORTEST",
      lines: [
        "// The least wait after a failure, and the most, in milliseconds.",
        "const FOLLOW_SHORTEST = 1_000;",
        "const FOLLOW_LONGEST = 30_000;",
        "",
      ],
    },
    {
      name: "sinceNewest",
      lines: [
        "/**",
        " * Since when to follow for only what is new to be told, out of the stamps of the",
        " * newest there are: a little before the newest, since one that was begun before it can",
        " * still turn up behind it. Where they do not reach back that far, from just after the",
        " * oldest of them: one that is there and is not known would be taken for new. By the",
        " * service's own stamps, and not by this computer's clock, which may say another time.",
        " */",
        "const sinceNewest = (stamps: readonly string[]): string | undefined => {",
        "const times = stamps.map((stamp) => Date.parse(stamp));",
        "const last = times[0];",
        "const oldest = times[times.length - 1];",
        "",
        "return last === undefined || oldest === undefined",
        "? undefined",
        ": new Date(Math.max(last - FOLLOW_LATE, ...(times.length < FOLLOW_NEWEST ? [] : [oldest + 1]))).toISOString();",
        "};",
        "",
      ],
    },
    {
      name: "forgettable",
      lines: [
        "/**",
        " * The keys that need not be remembered any more, once there are many: all but",
        ...either(
          () => [
            " * the newest that were made and the newest that were changed, each by itself, since a",
            " * connection goes back a little in both orders. None before there are three times as",
            " * many as are kept in one, so that the sorting is done seldom.",
          ],
          [
            " * the newest. None before there are three times as many as are kept, so that the",
            " * sorting is done seldom.",
          ],
        ),
        " */",
        `const forgettable = (told: ReadonlyMap<string, ${change === undefined ? "string" : "Readonly<{ made: string; changed: string }>"}>): readonly string[] => {`,
        "if (told.size <= 3 * FOLLOW_KEPT) return [];",
        "",
        ...either(
          () => [
            "const newest = (stampOf: (one: Readonly<{ made: string; changed: string }>) => string): readonly string[] =>",
            "[...told]",
            ".map(([key, one]) => ({ key, at: Date.parse(stampOf(one)) }))",
            ".sort((left, right) => right.at - left.at)",
            ".slice(0, FOLLOW_KEPT)",
            ".map(({ key }) => key);",
            "const kept = new Set([...newest((one) => one.made), ...newest((one) => one.changed)]);",
            "",
            "return [...told.keys()].filter((key) => !kept.has(key));",
          ],
          [
            "return [...told]",
            ".map(([key, made]) => ({ key, at: Date.parse(made) }))",
            ".sort((left, right) => right.at - left.at)",
            ".slice(FOLLOW_KEPT)",
            ".map(({ key }) => key);",
          ],
        ),
        "};",
        "",
      ],
    },
    {
      name: "afterFollowing",
      lines: [
        "/**",
        " * What comes after a connection that is over, or was never made: how long to wait",
        " * before the next, in milliseconds, or that there is none. `failures` is how many in a",
        " * row have not worked, none where this one was closed in order. `idle` is how many in a",
        " * row were closed in order and told nothing new: after the first of those the next is",
        " * made at once, and from then on after a second, or something that closes every",
        " * connection as it opens would be asked as fast as it can answer.",
        " *",
        " * Every kind of answer has an arm here, so one that is added later does not compile",
        " * until it is said what comes after it.",
        " */",
        "const afterFollowing = (",
        `reply: ${names.replyType},`,
        "failures: number,",
        "idle: number,",
        `): Readonly<{ kind: "wait"; milliseconds: number }> | Readonly<{ kind: "over"; reply: ${names.onReplyType} }> => {`,
        "// Twice as long each time.",
        "const longer = Math.min(FOLLOW_LONGEST, FOLLOW_SHORTEST * 2 ** Math.min(Math.max(failures - 1, 0), 10));",
        "",
        "switch (reply.kind) {",
        `case "ended":`,
        `return { kind: "wait", milliseconds: failures > 0 ? longer : idle > 1 ? FOLLOW_SHORTEST : 0 };`,
        `case "cut":`,
        `case "unreachable":`,
        `return { kind: "wait", milliseconds: longer };`,
        "// As long as the service says, and never not at all.",
        `case "busy":`,
        `return { kind: "wait", milliseconds: Math.max(FOLLOW_SHORTEST, reply.retryAfter * 1_000) };`,
        "// A service that failed, or something in front of one that is starting again.",
        "// Anything else that is not the routes' own stays what it is.",
        `case "unexpected":`,
        `return reply.status >= 500 || reply.status === 429 ? { kind: "wait", milliseconds: longer } : { kind: "over", reply };`,
        `case "stopped":`,
        `return { kind: "over", reply: { kind: "stopped" } };`,
        ...refusals.map((kind) => `case ${tsString(kind)}:`),
        `return { kind: "over", reply };`,
        "}",
        "};",
        "",
      ],
    },
    {
      name: "followedOn",
      lines: [
        "/**",
        " * Follows a list over one connection after another, telling each state of a record once.",
        " *",
        " * A turn for each connection, and none of them waiting on the next, which would hold",
        " * every one of them for as long as the program runs.",
        " */",
        "const followedOn = (",
        `client: ${names.clientType},`,
        `query: ${asked(names)},`,
        `onEvent: (event: ${names.onEventType}) => void | Promise<void>,`,
        "signal: AbortSignal,",
        `wait: NonNullable<${names.optionsType}["wait"]>,`,
        `): Promise<${names.onReplyType}> =>`,
        "new Promise((resolve, reject) => {",
        `const { filter, from = "now" } = query;`,
        ...either(
          () => [
            "// What was told, by key: when each was made, and when it had last been changed, which",
            "// is what tells one state of it from another. Added to as they come. A copy for each",
            "// would be a copy of thousands.",
            "const told = new Map<string, Readonly<{ made: string; changed: string }>>();",
          ],
          [
            "// What was told, by key, and when each was made. Added to as they come. A copy for",
            "// each would be a copy of thousands.",
            "const told = new Map<string, string>();",
          ],
        ),
        "",
        "/** Since when to follow, or why that cannot be known. What there is already is known by its key. */",
        `const beginning = async (): Promise<Readonly<{ kind: "begun"; since: string | undefined }> | ${names.replyType}> => {`,
        `if (from === "start") return { kind: "begun", since: undefined };`,
        `if (from !== "now") return { kind: "begun", since: from };`,
        "",
        "const reply = await client.list({",
        "limit: FOLLOW_NEWEST,",
        `sort: { by: ${tsString(change ?? since.stamp)}, descending: true },`,
        "...(filter === undefined ? {} : { filter }),",
        "});",
        "",
        `if (reply.kind !== "ok") return reply;`,
        "",
        "reply.page.items.forEach((record) => {",
        ...either(
          (field) => [
            `told.set(String(${access("record", resource.key.name)}), { made: ${access("record", since.stamp)}, changed: ${access("record", field)} });`,
          ],
          [
            `told.set(String(${access("record", resource.key.name)}), ${access("record", since.stamp)});`,
          ],
        ),
        "});",
        "",
        `return { kind: "begun", since: sinceNewest(reply.page.items.map((record) => ${access("record", change ?? since.stamp)})) };`,
        "};",
        "const turn = async (",
        "place: Readonly<{ since: string | undefined; after: string | undefined }> | undefined,",
        "failures: number,",
        "idle: number,",
        "): Promise<void> => {",
        `const begun = place === undefined ? await beginning() : { kind: "begun" as const, ...place };`,
        "const heard = { something: false, news: false };",
        `const since = begun.kind === "begun" ? begun.since : undefined;`,
        "const reply =",
        `begun.kind === "begun"`,
        "? await client.follow(",
        ...either(
          () => [
            "{",
            "...(filter === undefined ? {} : { filter }),",
            "// The moment is for a first connection. A place says it better.",
            "...(place?.after === undefined ? { changes: since ?? true } : { after: place.after, changes: true }),",
            "},",
          ],
          [
            "{",
            "...(place?.after === undefined ? {} : { after: place.after }),",
            // Narrowed to the later of the two moments, where the caller's filter has one too.
            // One that is no date is sent as it is, and the routes say so.
            "...(since === undefined ? (filter === undefined ? {} : { filter }) : { filter: { ...filter, " +
              `${keyText(since.from ?? "")}: laterOf(since, ${since.from === undefined ? "undefined" : `filter?.[${tsString(since.from)}]`}) } }),`,
            "},",
          ],
        ),
        "async (event) => {",
        "heard.something = true;",
        "",
        `if (event.kind === "current") return;`,
        "",
        `const key = String(${recorded(resource.key.name)});`,
        ...either(
          (field) => [
            "const before = told.get(key);",
            `const changed = ${recorded(field)};`,
            "",
            "// Told as it is. Or from before this began: a place goes back a little, which can",
            "// be so far.",
            "if (before?.changed === changed || (since !== undefined && Date.parse(changed) < Date.parse(since))) {",
            "return;",
            "}",
            "",
            `told.set(key, { made: ${recorded(since.stamp)}, changed });`,
          ],
          ["", "if (told.has(key)) return;", "", `told.set(key, ${recorded(since.stamp)});`],
        ),
        "forgettable(told).forEach((old) => told.delete(old));",
        "heard.news = true;",
        ...either(
          () => [
            "// A new connection tells as new what the last one told, and may tell it as it was",
            "// changed since.",
            `await onEvent(before === undefined ? event : { ...event, kind: "changed" });`,
          ],
          ["await onEvent(event);"],
        ),
        "},",
        "signal,",
        ")",
        ": begun;",
        "",
        "// Whatever came of it: a request that was hung up on is one that did not arrive.",
        `if (signal.aborted) return resolve({ kind: "stopped" });`,
        "",
        `const failed = !heard.something ? failures + 1 : reply.kind === "ended" ? 0 : 1;`,
        "const still = failed === 0 && !heard.news ? idle + 1 : 0;",
        "const next = afterFollowing(reply, failed, still);",
        "",
        `if (next.kind === "over") return resolve(next.reply);`,
        "// Up to a quarter more. A service that starts again cuts everybody off at one",
        "// moment, and they should not all be back at one moment.",
        "if (next.milliseconds > 0) {",
        "await wait(Math.round(next.milliseconds * (1 + Math.random() / 4)), signal);",
        "}",
        `if (signal.aborted) return resolve({ kind: "stopped" });`,
        "",
        "void turn(",
        `begun.kind === "begun" ? { since, after: reply.kind === "ended" || reply.kind === "cut" ? reply.after : place?.after } : undefined,`,
        "failed,",
        "still,",
        ").catch(reject);",
        "};",
        "",
        "void turn(undefined, 0, 0).catch(reject);",
        "});",
        "",
      ],
    },
    {
      name: "laterOf",
      lines: [
        "/** The later of two moments, where there are two. One that is no date is kept, for the routes to refuse. */",
        "const laterOf = (one: string, other: string | undefined): string =>",
        "other === undefined || Date.parse(other) <= Date.parse(one) ? one : other;",
        "",
      ],
    },
  ];
};

/**
 * The method itself. It follows with a client of its own, made of the same
 * options, every request of which ends with the signal: `list` takes none, and
 * a service that never answers it would hold a program that was told to stop.
 */
export const followOnMethod = (names: FollowOnNames): readonly string[] => [
  "followOn: (query, onEvent, signal = new AbortController().signal) =>",
  "followedOn(",
  `${names.factory}({ ...options, fetch: (url, init) => send(url, { ...init, signal }) }),`,
  "query,",
  "onEvent,",
  "signal,",
  "options.wait ?? pause,",
  "),",
];
