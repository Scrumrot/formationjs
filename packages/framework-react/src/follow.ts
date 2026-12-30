import type { GeneratedFile } from "@formationjs/core";

import type { ListPageCall } from "./list-page.js";
import { inOrder, quoted } from "./sayings.js";

/**
 * A hook that follows a list, for a resource whose list is followed: what
 * whoever draws new records as they come has to do and should not have to
 * write. The generated client's `follow` is one connection and says how it
 * ended. What comes after that is here: going on from the last place, waiting
 * as long as the service asked or a little longer each time, stopping when
 * nobody is there to see it, and never telling one record twice.
 *
 * It is a module of its own and not part of the page's hook, because the page
 * is only its first caller. A screen of the project's own (the messages of
 * one conversation) follows the same list and has no use for a table.
 *
 * It draws nothing and says nothing: how it stands is a union, and what is
 * said of that is the caller's.
 */

export type FollowInput = Readonly<{
  /** The entity's name: `Message`. */
  name: string;
  /** One of them, and many, as they are said mid-sentence. */
  noun: string;
  plural: string;
  /** The property of a record that is its key. */
  key: string;
  /**
   * The field a record is stamped in with the moment it was made, which the
   * list is in the order of: a list that is followed has one. `from` is the
   * member of the client's filter that asks for the records made since.
   */
  stamp: Readonly<{ name: string; from: string }>;
  /**
   * The field that says when a record was last changed, where the routes can tell a
   * change by one: the hook then takes `onChanged`. Absent, the hook is written
   * without it, to the letter.
   */
  change?: string;
  /** How long a record may take to become visible and still be told, in milliseconds. The routes' number. */
  late: number;
  /**
   * How many of the records it sent one connection remembers, by the routes' number.
   * It bounds what a connection can be sent again, and so what the hook has to keep.
   */
  sent: number;
  client: Readonly<{
    /** The client's module, as this module imports it: `./client`. */
    from: string;
    type: string;
    /** Exported type of one record as the client hands it back. */
    record: string;
    list: ListPageCall;
    /** The method that follows the list, with the exported type of what it is answered. */
    follow: ListPageCall & Readonly<{ reply: string }>;
  }>;
  /** What the client's list and its `follow` are narrowed by: the exported type, and its module. */
  filter: Readonly<{ type: string; from: string }>;
  /**
   * The hook that hands back the client with what it follows told to the
   * app's cache, where the project keeps one, and its module. Absent, the
   * client is asked as it is.
   */
  data?: Readonly<{ from: string; hook: string }>;
}>;

export type FollowBinding = Readonly<{
  /** The module, relative to the resource's folder, without extension. */
  module: string;
  hook: string;
  /** The exported type of how it stands. */
  following: string;
}>;

/** What the hook of a resource is called, for whatever imports it before it is written. */
export const followBinding = (name: string): FollowBinding => ({
  module: `use${name}Follow`,
  hook: `use${name}Follow`,
  following: `${name}Following`,
});

/** `record.id`, or `record["order-id"]` where the key is not a name. */
const at = (object: string, key: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${object}.${key}` : `${object}[${quoted(key)}]`;

const when = (test: boolean, text: string): string => (test ? text : "");

/** The reply that says a question could not be read: a place no longer taken is one. */
const INVALID = "invalid";

/** The two no route chose. The first is always worth another try, and the second by its status. */
const UNREACHABLE = "unreachable";
const UNEXPECTED = "unexpected";

/** The ways only a connection ends, each of which is worth another. */
const CONNECTION: readonly string[] = ["ended", "cut", "stopped", "busy"];

/** How many of the newest records are asked for, to know where "now" is. */
const NEWEST = 20;

/**
 * Every reason following a list can be over for, in the order the hook's type has them:
 * what the routes refuse with, an answer that is not theirs, and a caller's own function
 * that threw. For whatever has something to say of each.
 */
export const followEndings = (follow: ListPageCall, list: ListPageCall): readonly string[] => [
  ...inOrder(
    [...follow.others, ...list.others].filter(
      (kind) => kind !== UNREACHABLE && kind !== UNEXPECTED && !CONNECTION.includes(kind),
    ),
  ),
  UNEXPECTED,
  "failed",
];

const typeImports = (input: FollowInput): string => {
  const typed = [
    { type: input.client.type, from: input.client.from },
    { type: input.client.follow.reply, from: input.client.from },
    { type: input.client.record, from: input.client.from },
    { type: input.filter.type, from: input.filter.from },
  ];

  return typed
    .map(({ from }) => from)
    .filter((from, index, all) => all.indexOf(from) === index)
    .map(
      (from) =>
        `import type { ${typed
          .filter((entry) => entry.from === from)
          .map(({ type }) => type)
          .join(", ")} } from ${quoted(from)};`,
    )
    .join("\n");
};

/** The module, its path relative to the resource's folder. Unformatted. */
export const emitFollow = (input: FollowInput): GeneratedFile => {
  const { name, noun, plural, stamp, change, data } = input;
  // A text for a list that can tell of a change, and the one for every other.
  const either = (changing: string, plain: string): string =>
    change === undefined ? plain : changing;
  const { hook, module, following } = followBinding(name);
  const { type: clientType, record, list, follow } = input.client;
  const options = `${name}FollowOptions`;
  // Everything but the two that are looked at apart: each ends it.
  const refusals = inOrder(
    [...follow.others, ...list.others].filter(
      (kind) => kind !== UNREACHABLE && kind !== UNEXPECTED && !CONNECTION.includes(kind),
    ),
  );
  const rereads = refusals.includes(INVALID);

  const content = `import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

${typeImports(input)}${when(data !== undefined, `\nimport { ${data?.hook ?? ""} } from ${quoted(data?.from ?? "")};`)}

// Follows the list of ${plural}: hands over each new ${noun} as it comes, and says
// how it stands. The generated page counts them with it. A screen of your own
// is written on it too, the ${plural} of one conversation for example:
//
//   const [held, setHeld] = useState<readonly ${record}[]>([]);
//   const following = ${hook}({
//     client,
//     from: "start",
//     filter,
//     onRecord: (record) => setHeld((before) => [...before, record]),
//   });
//
${either(
  `// New ${plural} are all it tells, unless it is given \`onChanged\` too. Then one that
// was changed is told as well, as it is by now:
//
//     onChanged: (record) =>
//       setHeld((before) => [...before.filter((one) => ${at("one", input.key)} !== ${at("record", input.key)}), record]),
//
// It may be one that was not told before: one that became the caller's, or came to
// answer the filter. So put it where its key is, and add it where there is none.
//
// One that was deleted is not told, and neither is one the caller is no longer given
// or that no longer answers the filter: ask the list for those.`,
  `// New ${plural} are all it tells. One that was changed or deleted is not told,
// and neither is one the caller is no longer given: ask the list for those.`,
)}

/** Why there is no connection just now, where another will be made. */
export type ${name}FollowInterrupted = "cut" | "busy" | ${quoted(UNREACHABLE)} | ${quoted(UNEXPECTED)};

/**
 * Why it is over: what the routes answered, which they would answer again.
 * \`unexpected\` is an answer that is not these routes' own. \`failed\` is
 * \`onRecord\`${either(" or `onChanged`", "")} having thrown.
 */
export type ${name}FollowEnded = ${followEndings(follow, list).map(quoted).join(" | ")};

/** How following the list stands. */
export type ${following} =
  /** Not asked to (\`enabled\`). */
  | Readonly<{ kind: "off" }>
  /** Nobody can see the tab, so no connection is held. It goes on when somebody can. */
  | Readonly<{ kind: "hidden" }>
  /** On its way: what the list has already is not all told, or not all known. */
  | Readonly<{ kind: "starting" }>
  /** Everything there was has been told, and what comes now is new. */
  | Readonly<{ kind: "following" }>
  /**
   * There is no connection, and it is tried again by itself. It stands like
   * this until the list is followed again and has caught up. \`failures\` is how
   * many times in a row it has not worked: one is most often a service that is
   * starting again, and not worth a word to anybody.
   */
  | Readonly<{ kind: "waiting"; because: ${name}FollowInterrupted; failures: number }>
  /**
   * Over, and not tried again until \`again\` is called, which goes on from the last
   * place. A tab that is hidden and shown does not try it. \`enabled\` put off and on
   * again does, and so does anything that begins anew.
   */
  | Readonly<{ kind: "ended"; because: ${name}FollowEnded; again: () => void }>;

export type ${options} = Readonly<{
  /**
   * The routes, called. Make it once, outside the component or in a
   * \`useMemo\`: a new client begins anew, so one made on every render never
   * gets anywhere.
   */
  client: ${clientType};
  /**
   * Called with each ${noun}, once, oldest first. Not once more after a
   * connection was lost and made again: that is seen to here. What it returns
   * is not waited for.
   */
  onRecord: (record: ${record}) => void;${either(
    `
  /**
   * Called with each ${noun} that is changed, as it is by then: once a change, and
   * once for several made in one moment. Only where this is given are changes asked
   * for, which is a second question to the database each turn. Given or not is part
   * of what is followed: the one after the other begins anew.
   */
  onChanged?: ((record: ${record}) => void) | undefined;`,
    "",
  )}
  /** Only the ${plural} the list is narrowed to. Another filter begins anew. */
  filter?: ${input.filter.type} | undefined;
  /**
   * \`now\`, unless it is said: only what is made from here on. \`start\`: every
   * ${noun} the list has first, however many those are, and then the new ones.
   */
  from?: "now" | "start";
  /**
   * Who is looking, as any text that is another for somebody else. For an app
   * whose \`client\` stays the same when that changes, as where a certificate
   * says who it is. Another begins anew, and what was followed for the last
   * one is let go of first.
   */
  viewer?: string | undefined;
  /** Another number begins anew: from now, or from the start, as \`from\` says. */
  turn?: number;
  /** \`false\` follows nothing: for somebody who may not list, or a screen with nothing to follow yet. */
  enabled?: boolean;
  /** The pause between two tries, which ends early when its signal is aborted. A test passes its own. */
  wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}>;

type ListReply = Awaited<ReturnType<${clientType}[${quoted(list.name)}]>>;

/** How asking where "now" is, or following from there, came to an end. */
type Outcome = Exclude<ListReply, { kind: ${quoted(list.done)} }> | ${follow.reply};

/** Where it has got to. Kept while a tab is hidden, and from one connection to the next. */
type Place = Readonly<{
  /** What the stream is narrowed to: what was asked for, and since when. */
  filter: ${input.filter.type} | undefined;
  /** The place the next connection goes on from. */
  after: string | undefined;
${either(
  `  /**
   * The moment the first connection begins at, where changes are asked for and only
   * what is made or changed from now on is to be told. The list had what is older.
   */
  since: string | undefined;
  /**
   * The keys of what is not to be told, or not again, each with when that one was made
   * and had last been changed. A connection that goes on from a place begins a little
   * before it, so some come twice, and one that was changed since is the only one that
   * is news. The newest only (\`bounded\`).
   */
  told: ReadonlyMap<string, Version>;`,
  `  /**
   * The keys of what is not to be told, or not again, each with when that one was
   * made. A connection that goes on from a place begins a little before it, so some
   * come twice. The newest only (\`bounded\`).
   */
  told: ReadonlyMap<string, string>;`,
)}
  /**
   * Since when everything that was told is still known by its key, where some of it
   * is not kept any more. A place the service refuses is let go of for this moment.
   */
  known?: string;
}>;

const keyOf = (record: ${record}): string => String(${at("record", input.key)});${either(
    `

/** When one was last changed, which is what tells one version of it from another. */
const versionOf = (record: ${record}): string => String(${at("record", change ?? "")});

/** What is kept of one that was told: when it was made, and when it had last been changed. */
type Version = Readonly<{ made: string; changed: string }>;

const toldOf = (record: ${record}): Version => ({
  made: ${at("record", stamp.name)},
  changed: versionOf(record),
});`,
    "",
  )}

/** How many of the newest ${plural} are asked for, to know what there is already. */
const NEWEST = ${NEWEST};

/**
 * How long a ${noun} may take to be seen after the moment it is stamped with, in
 * milliseconds: how far the routes read back, and so how far this does.
 */
const LATE = ${input.late.toLocaleString("en-US").replaceAll(",", "_")};

/**
 * How many of the newest that were told are kept, so that a page left open for days
 * keeps no more than one of an hour. Twice what a connection of the service remembers
 * having sent, which bounds how many it can be going back over.
 */
const KEPT = ${(input.sent * 2).toLocaleString("en-US").replaceAll(",", "_")};

/**
 * What a new connection goes on with: the place, and no more than the newest of what
 * was told.${either(
   ` The newest that were made and the newest that were changed, each by itself:
 * the service goes back a little in both orders. The last one made may have been told
 * long before the changes since, and is sent again all the same.`,
   "",
 )}
 *
 * What is not kept would be taken for new, if it came again. No place goes back so far.
 * Where there is no place any more, \`known\` is where to begin instead: just after the
 * oldest that is kept, since others of that same moment may not be.
 *
 * Only for a connection after one that had caught up. Before that, a ${noun} that is
 * still to come may be no later than that moment, and would never be told.
 */
const bounded = (place: Place): Place => {
  if (place.told.size <= KEPT) return place;

${either(
  `  // Each stamp is read once, and not at every comparison: two sorts of forty thousand
  // held a page up for almost half a second, each time its tab was shown again.
  const newest = (stampOf: (one: Version) => string): readonly (readonly [string, Version])[] =>
    [...place.told]
      .map((one) => ({ one, at: Date.parse(stampOf(one[1])) }))
      .sort((left, right) => right.at - left.at)
      .slice(0, KEPT)
      .map(({ one }) => one);
  const made = newest((one) => one.made);
  const changed = newest((one) => one.changed);
  // From the later of the two on, both are known.
  const oldest = Math.max(
    ...made.slice(-1).map(([, one]) => Date.parse(one.made)),
    ...changed.slice(-1).map(([, one]) => Date.parse(one.changed)),
  );

  return {
    ...place,
    told: new Map([...made, ...changed]),
    known: new Date(oldest + 1).toISOString(),
  };`,
  `  const newest = [...place.told]
    .sort(([, one], [, other]) => Date.parse(other) - Date.parse(one))
    .slice(0, KEPT);
  const oldest = Math.max(...newest.slice(-1).map(([, made]) => Date.parse(made)));

  return { ...place, told: new Map(newest), known: new Date(oldest + 1).toISOString() };`,
)}
};

/**
 * Since when to follow, for only what is new to be told: a little before the
 * newest there is, since one that was begun before it can still turn up behind
 * it. What there is already in that time is known by its key. Where the ones
 * that were asked for do not reach back that far, from just after the oldest
 * of them: one that is there and is not known would be taken for new.
 *
 * By the service's own stamps and not by this computer's clock, which may say
 * another time.
 */
const sinceOf = (${either(
    `
  newest: readonly ${record}[],
  stampOf: (record: ${record}) => string,
  asked: string | undefined,
`,
    `newest: readonly ${record}[], asked: string | undefined`,
  )}): string | undefined => {
  const stamps = newest.map((record) => Date.parse(${either("stampOf(record)", at("record", stamp.name))}));
  const last = stamps[0];
  const oldest = stamps[stamps.length - 1];

  return last === undefined || oldest === undefined
    ? asked
    : new Date(
        Math.max(
          last - LATE,
          ...(newest.length < NEWEST ? [] : [oldest + 1]),
          ...(asked === undefined ? [] : [Date.parse(asked)]),
        ),
      ).toISOString();
};

/**
 * Where a first connection begins.
 *
 * A stream with no place begins at the start of the list and sends all of it,
 * which for a list of thousands is a great deal to read past. So for \`now\` the
 * newest are asked for first. An empty list has none, and then every ${noun}
 * there will be is new.${either(
   `
 *
 * Where changes are asked for, the ones asked for first are those last changed, and
 * the stream is told to begin at a moment. The filter is left as it was given: one
 * that said since when would say it of when a ${noun} was made, and keep back every
 * change to an older one.`,
   "",
 )}
 */
const beginning = async (
  client: ${clientType},
  from: "now" | "start",
  filter: ${input.filter.type} | undefined,${either("\n  changes: boolean,", "")}
): Promise<Readonly<{ kind: "begun"; place: Place }> | Exclude<ListReply, { kind: ${quoted(list.done)} }>> => {
  if (from === "start") {
    return { kind: "begun", place: { filter, after: undefined, ${either("since: undefined, told: new Map()", "told: new Map()")} } };
  }

  const reply = await client.${list.name}({
    limit: NEWEST,
    offset: 0,
    sort: { by: ${either(`changes ? ${quoted(change ?? "")} : ${quoted(stamp.name)}`, quoted(stamp.name))}, descending: true },
    ...(filter === undefined ? {} : { filter }),
  });

  if (reply.kind !== ${quoted(list.done)}) return reply;

  const newest = reply.page.items;
${either(
  `  const told = new Map(newest.map((record) => [keyOf(record), toldOf(record)] as const));

  if (changes) {
    const since = sinceOf(newest, versionOf, undefined);

    return { kind: "begun", place: { filter, after: undefined, since, told } };
  }

  const since = sinceOf(
    newest,
    (record) => ${at("record", stamp.name)},
    filter?.[${quoted(stamp.from)}],
  );

  return {
    kind: "begun",
    place: {
      filter: since === undefined ? filter : { ...filter, ${quoted(stamp.from)}: since },
      after: undefined,
      since: undefined,
      told,
    },
  };`,
  `  const since = sinceOf(newest, filter?.[${quoted(stamp.from)}]);

  return {
    kind: "begun",
    place: {
      filter: since === undefined ? filter : { ...filter, ${quoted(stamp.from)}: since },
      after: undefined,
      told: new Map(newest.map((record) => [keyOf(record), ${at("record", stamp.name)}] as const)),
    },
  };`,
)}
};

/** The least wait after a failure, and the most, in milliseconds. */
const SHORTEST = 1_000;
const LONGEST = 30_000;

/** What to wait after so many failures in a row: twice as long each time. */
const backingOff = (failures: number): number =>
  Math.min(LONGEST, SHORTEST * 2 ** Math.min(failures - 1, 10));

/**
 * A wait, and up to a quarter more. A service that starts again cuts everybody
 * off at one moment, and they should not all be back at one moment.
 */
const spread = (milliseconds: number): number => Math.round(milliseconds * (1 + Math.random() / 4));

/** What to do about a connection that is over, or was never made. */
type Next =
  | Readonly<{ kind: "go on" }>
  | Readonly<{ kind: "wait"; because: ${name}FollowInterrupted; milliseconds: number }>
  | Readonly<{ kind: "over"; because: ${name}FollowEnded }>;

/**
 * \`failures\` counts this one, and is one where the connection had told
 * something. Every kind of answer has an arm here, so one the client gains
 * later does not compile until it is said what comes after it.
 */
const nextAfter = (reply: Outcome, heard: boolean, failures: number): Next => {
  switch (reply.kind) {
    // In order, as every connection ends after a while. One that told nothing
    // is no such end.
    case "ended":
      return heard
        ? { kind: "go on" }
        : { kind: "wait", because: "cut", milliseconds: backingOff(failures) };
    case "cut":
    // What was passed to stop it is this hook's own, and is looked at before
    // this is asked.
    case "stopped":
      return { kind: "wait", because: "cut", milliseconds: backingOff(failures) };
    // As long as the service says, and never not at all.
    case "busy":
      return {
        kind: "wait",
        because: "busy",
        milliseconds: Math.max(SHORTEST, reply.retryAfter * 1_000),
      };
    case ${quoted(UNREACHABLE)}:
      return { kind: "wait", because: ${quoted(UNREACHABLE)}, milliseconds: backingOff(failures) };
    // A service that failed, or something in front of one that is starting
    // again. Anything else that is not the routes' own (a page to sign in on,
    // a service that does not know of following) stays what it is.
    case ${quoted(UNEXPECTED)}:
      return reply.status >= 500 || reply.status === 429
        ? { kind: "wait", because: ${quoted(UNEXPECTED)}, milliseconds: backingOff(failures) }
        : { kind: "over", because: ${quoted(UNEXPECTED)} };
${refusals.map((kind) => `    case ${quoted(kind)}:`).join("\n")}
      return { kind: "over", because: reply.kind };
  }
};

/** A pause that ends when its time is up or its signal is aborted, and leaves nothing behind. */
const pause = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);

    signal.addEventListener("abort", done);
  });

const watchingTab = (changed: () => void): (() => void) => {
  document.addEventListener("visibilitychange", changed);

  return () => document.removeEventListener("visibilitychange", changed);
};

/**
 * Whether nobody can see the tab. A browser makes six connections to a site in
 * all, over every tab, where nothing in front of it speaks HTTP/2: six tabs
 * left open that each held one would leave none for any request.
 */
const useHidden = (): boolean =>
  useSyncExternalStore(
    watchingTab,
    () => document.visibilityState === "hidden",
    () => false,
  );

/**
 * Follows the list for as long as the component is drawn: one connection at a
 * time, made again when it is lost. It is let go of when the component leaves,
 * which is what signing out comes to in an app that stops drawing its pages.
${when(
  data !== undefined,
  ` *
 * What it is told is told to the app's cache as well, so it is drawn under the
 * same provider as the pages are.
`,
)} */
export const ${hook} = ({
  client,
  onRecord,${either("\n  onChanged,", "")}
  filter,
  from = "now",
  viewer,
  turn = 0,
  enabled = true,
  wait = pause,
}: ${options}): ${following} => {
${when(data !== undefined, `  const heardClient = ${data?.hook ?? ""}(client);\n`)}  // As text, so that a filter made on every render is the same one.
  const narrowed = JSON.stringify(filter ?? {});${either(
    `
  const changes = onChanged !== undefined;`,
    "",
  )}
  // What is followed, and how far it has got: another for anything that makes
  // it another list. It outlives a connection and a tab that is hidden. It is
  // written to as records come, and nothing that is drawn is read from it.
  // \`caughtUp\` is whether the last connection had told all there was.
  const list = useMemo<{ place: Place | undefined; over: boolean; caughtUp: boolean }>(
    () => ({ place: undefined, over: false, caughtUp: false }),
    [client, viewer, narrowed, from, turn${either(", changes", "")}],
  );
  const [stood, setStood] = useState<Readonly<{ of: unknown; now: ${following} }>>();
  const [tries, setTries] = useState(0);
  const hidden = useHidden();
  // Whoever draws this hands over a new function each time, which is no reason
  // to begin again.
  const latest = useRef({ onRecord, ${either("onChanged, ", "")}wait });

  useEffect(() => {
    latest.current = { onRecord, ${either("onChanged, ", "")}wait };
  });

  useEffect(() => {
    if (!enabled) {
      // Whoever puts it on again asks for it to be tried: somebody who has signed in,
      // for example.
      list.over = false;

      return undefined;
    }

    // It ended, and nobody has asked for it again: the tab was hidden or shown.
    // What it stands at is left as it is.
    if (list.over) return undefined;

    const leaving = new AbortController();
    const { signal } = leaving;
    const stands = (now: ${following}): void => setStood({ of: list, now });
    const over = (because: ${name}FollowEnded): void => {
      list.over = true;
      stands({
        kind: "ended",
        because,
        again: () => {
          list.over = false;
          setTries((times) => times + 1);
        },
      });
    };

    const tried = async (failures: number): Promise<void> => {
      // Waited for whatever it is. React draws a component twice while
      // developing and lets go of the first at once, and by the next line that
      // one knows: so it never opens a connection.
      const begun = await (list.place === undefined
        ? beginning(${data === undefined ? "client" : "heardClient"}, from, filter${either(", changes", "")})
        : { kind: "begun" as const, place: list.place });

      // Kept also where this one has been let go of: the earliest time that is
      // known of is the one to go on from.
      if (begun.kind === "begun") list.place = list.place ?? begun.place;
      // In a tab nobody can see, that much and no connection: what is stored
      // from here on is told once somebody looks.
      if (signal.aborted || (hidden && begun.kind === "begun")) return;

      const heard = { something: false };
      const followed = (from: Place): Promise<Outcome> => {
        const place = list.caughtUp ? bounded(from) : from;
        // Added to as they come: a copy for each would be a copy of thousands.
        const told = new Map(place.told);

        list.place = { ...place, told };
        list.caughtUp = false;

        return ${data === undefined ? "client" : "heardClient"}.${follow.name}(
          {
            ...(place.after === undefined ? {} : { after: place.after }),
            ...(place.filter === undefined ? {} : { filter: place.filter }),${either(
              `
            // The moment is for a first connection. A place says it better.
            ...(changes
              ? { changes: place.after === undefined ? (place.since ?? true) : (true as const) }
              : {}),`,
              "",
            )}
          },
          (event) => {
            if (signal.aborted) return;

            heard.something = true;

            if (event.kind === "current") {
              list.caughtUp = true;
              stands({ kind: "following" });

              return;
            }

            const key = keyOf(event.record);

            list.place = { ...place, after: event.after, told };

${either(
  `            const version = versionOf(event.record);
            const before = told.get(key);

            // Known as it is, or known at all where no change is asked for. And one
            // from before this began: a place goes back a little, which can be so far.
            if (
              before?.changed === version ||
              (before !== undefined && !changes) ||
              (place.since !== undefined && Date.parse(version) < Date.parse(place.since))
            ) {
              return;
            }

            told.set(key, toldOf(event.record));

            // A connection begun again tells as new what was told on the last one, and
            // may tell it as it was changed since.
            if (event.kind === "changed" || before !== undefined) {
              latest.current.onChanged?.(event.record);
            } else {
              latest.current.onRecord(event.record);
            }`,
  `            if (told.has(key)) return;

            told.set(key, ${at("event.record", stamp.name)});
            latest.current.onRecord(event.record);`,
)}
          },
          signal,
        );
      };
      const reply = begun.kind === "begun" ? await followed(list.place ?? begun.place) : begun;

      if (signal.aborted) return;
${when(
  rereads,
  `
      // The place itself may be what was refused: one kept from before the
      // service was changed. It is let go of once, and what then comes again is
      // known by its key: all of it, or all since the moment that is kept for this.
      if (reply.kind === ${quoted(INVALID)} && list.place?.after !== undefined) {
        const { known } = list.place;

        list.place = {
          ...list.place,
          after: undefined,
          ...(known === undefined
            ? {}
            : ${either(
              `changes
              ? { since: known }
              : { filter: { ...list.place.filter, ${quoted(stamp.from)}: known } }`,
              `{ filter: { ...list.place.filter, ${quoted(stamp.from)}: known } }`,
            )}),
        };

        return tried(failures);
      }
`,
)}
      const failed = heard.something ? 1 : failures + 1;
      const next = nextAfter(reply, heard.something, failed);

      switch (next.kind) {
        case "over":
          return over(next.because);
        // Still following, as far as anybody is told: what is stored in the
        // meantime comes with the next one. After a moment and not at once, so
        // that something in front of the service that closes every connection
        // as it opens is not asked as fast as it can answer.
        case "go on":
          await latest.current.wait(spread(SHORTEST), signal);

          return signal.aborted ? undefined : tried(0);
        case "wait":
          stands({ kind: "waiting", because: next.because, failures: failed });
          await latest.current.wait(spread(next.milliseconds), signal);

          return signal.aborted ? undefined : tried(failed);
      }
    };

    // Nothing of what it stood at before, where this goes on after a tab was
    // hidden: it is not following yet.
    setStood(undefined);
    void tried(0).catch((cause: unknown) => {
      if (!signal.aborted) over("failed");

      // Whoever wrote \`onRecord\`${either(" or `onChanged`", "")} is still to hear of it.
      throw cause;
    });

    return () => leaving.abort();
    // Not \`from\`, \`filter\`${either(", `changes`", "")} and the client: another of any is another \`list\`.
  }, [list, enabled, hidden, tries]);

  return !enabled
    ? { kind: "off" }
    : hidden
      ? { kind: "hidden" }
      : stood?.of === list
        ? stood.now
        : { kind: "starting" };
};
`;

  return { path: `${module}.ts`, content };
};
