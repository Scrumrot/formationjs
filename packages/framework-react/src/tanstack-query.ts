import type { GeneratedFile } from "@formationjs/core";
import { unusedName } from "@formationjs/core";

import type { ListPageCall } from "./list-page.js";
import { inOrder, quoted } from "./sayings.js";

/**
 * A data layer for the generated pages, written for TanStack Query: one cache
 * for a caller, which every page of an app reads through.
 *
 * Without one a page asks the client by hand and keeps what came back for
 * itself. That is right for an app that draws one page at a time, and it is
 * what every project had before there was a choice. A screen of the project's
 * own that draws two pages side by side finds what it costs: each asks for
 * itself, and a write made on one is not seen on the other until it is opened
 * again.
 *
 * Two modules are written, and they are the only two that name the library:
 *
 * - one for each resource (`emitQueries`), with a hook for a page of its
 *   list, one for a record, its client with every read asked through the
 *   cache, and its client with every write told to the cache. A page's own
 *   hook imports those and no library, so the page is one text whichever
 *   library the cache is.
 * - one for the app (`emitDataProvider`), beside the module that lists its
 *   pages: the provider those hooks find their cache through, and the rule
 *   for whose a cache is.
 *
 * Text and not a tree, as a page's hook is, and for its reason.
 *
 * What a cache must never do is draw for one caller what the routes answered
 * another. Five things in what is written here see to that, and each is said
 * again where it is written:
 *
 * - a cache is found by who is looking and what sends, and a new one is empty
 *   (`cacheFor`);
 * - a cache no page is drawn under is emptied, which is what signing out, a
 *   sign-in that ran out and a new token all come to (`DataProvider`);
 * - emptying one drops what was on its way for it: nothing is asked for it
 *   again, and whoever awaited the answer is told that none came (`asked`);
 * - a reply that says the routes do not know the caller drops the answers
 *   held, whatever the app then does about it, and leaves every hook on the
 *   question it was reading. One that is being asked for a hook is left to
 *   the reply on its way (`answered`), and a write that calls that request
 *   off once its page has gone takes it out (`told`);
 * - nothing held is taken for current, whatever the computer's clock says:
 *   a hook that comes to a question and a read asked through the cache both
 *   have the routes asked (`ASKED`, `asked`).
 *
 * A sixth is a page's own, and is written with the page (`list-page.ts`):
 * what the cache held for a list is drawn only while the routes are asked,
 * with what acts on a row withheld, and never outlives their answer.
 *
 * And nothing here stores anything: no module written names a place a
 * browser keeps things in.
 *
 * The library is imported by what is generated and by nothing here: this
 * package writes the words `@tanstack/react-query` and does not depend on it.
 */

/** The package the two modules import. */
const LIBRARY = "@tanstack/react-query";

/**
 * The library's type of a cache, and what a resource's module calls it where
 * something of the resource's own has that name. A client's type is
 * `<Name>Client`, so a resource called Query has a `QueryClient` of its own,
 * and the module imports both: it was written with the one name imported
 * twice, and meant either by it. The client keeps its name, which its own
 * module exports. The library's is what gives way, and only in the module of
 * a resource that needs it to: every other one is written as it always was.
 */
const CACHE_TYPE = "QueryClient";
const CACHE_TYPE_APART = "AppCache";

/** The module of one resource's hooks, in its folder, without extension. */
export const QUERIES_MODULE = "queries";

/** The provider's name, in the module beside the app's pages. */
export const DATA_PROVIDER = "DataProvider";

/**
 * The function that finds the cache of whoever is looking, in the same
 * module: what the provider draws with, and what the module of pages makes
 * the clients a page is handed read through.
 */
export const DATA_CACHE = "cacheFor";

/**
 * The replies a write is given before anything was stored: who is asking was
 * not known or not allowed, or what was sent could not be read or was not
 * valid. After one of them the cache is as true as it was, and nothing is
 * asked for again. Every other reply tells the cache, the two no route chose
 * among them (`unreachable`, `unexpected`): the write may have been made. So
 * does a kind this list has never heard of, which is the side to be wrong on.
 *
 * It is what keeps a form that was filled in wrongly from asking for every
 * list on screen again, each of them a line in the service's record of who
 * read what.
 */
export const UNSTORED: readonly string[] = [
  "unauthenticated",
  "forbidden",
  "invalid",
  "too_large",
  "malformed",
];

export type QueriesInput = Readonly<{
  /** The entity's name: `Order`. */
  name: string;
  /** One of them, as it is said mid-sentence: `order`. */
  noun: string;
  /**
   * Its URL segment, which is what its answers are kept under: a project
   * cannot have two resources of one segment, so two resources cannot be
   * given each other's answers.
   */
  slug: string;
  client: Readonly<{
    /** The client's module, as this module imports it: `./client`. */
    from: string;
    /** Exported type of the client. */
    type: string;
    /** The method that answers with a page of the list. */
    list: ListPageCall;
    /** The method that answers with one record, where the client has one. */
    read?: ListPageCall;
    /**
     * Every method of the client that writes, as its adapter names them: the
     * ones for an operation, and the ones beside those (a file of records, a
     * revision). Each is wrapped, so that there is no way to write through
     * the hook's client that the cache is not told of.
     */
    writes: readonly ListPageCall[];
    /** The method that follows the list, where the resource's list is followed. */
    follow?: ListPageCall;
    /** Whether that one can tell of a record that was changed too. */
    changes?: true;
  }>;
}>;

/**
 * What a page's hook is told of the module: its name, and the hooks it
 * exports. The same shape whatever library wrote it, which is what lets a
 * page be one text under any of them.
 */
export type QueriesBinding = Readonly<{
  /** The module, relative to the resource's folder, without extension. */
  module: string;
  /** The hook for a page of the list. */
  list: string;
  /** The hook for one record. Absent where the client reads none. */
  record?: string;
  /** The hook that hands back the client with its writes told. Absent where it has none. */
  writes?: string;
  /**
   * The hook that hands back the client with its reads asked through the
   * cache: for a read that is not drawn from what the cache holds, as a form
   * that opens on a record is.
   */
  reads: string;
  /**
   * The same as a function of the cache and the client, for where no hook
   * can be called: the module of pages, which is above the provider and
   * hands a page the clients of the resources its records point at.
   */
  through: string;
  /**
   * The hook that hands back the client with what it follows told to the
   * cache. Absent where the list is not followed.
   */
  heard?: string;
}>;

export type Queries = Readonly<{
  binding: QueriesBinding;
  /** The module, its path relative to the resource's folder. Unformatted. */
  file: GeneratedFile;
}>;

const when = (test: boolean, text: string): string => (test ? text : "");

/** `PurchaseOrder` as a name that starts small: `purchaseOrder`. */
const lowerFirst = (name: string): string => `${name.charAt(0).toLowerCase()}${name.slice(1)}`;

/** The reply that says the routes do not know who is asking. */
const UNKNOWN_CALLER = "unauthenticated";

/**
 * The reply a client gives where a request came to nothing, with why
 * (`cause`). A read asked through the cache that has no answer of the
 * routes to hand back is answered with this one, where the client's method
 * has it: its cache was emptied under it, its question was taken out, or
 * nothing was asked. It is in the client's own union, so whoever awaited the
 * read handles it already, and it holds nothing the routes said.
 */
const NO_ANSWER = "unreachable";

/**
 * One resource's module: what its routes answered, kept, and the hooks a
 * page reads and writes through.
 */
export const emitQueries = (input: QueriesInput): Queries => {
  const { name, noun, slug } = input;
  const { list, read, writes, follow, type: clientType } = input.client;
  const reads = read !== undefined;
  const tells = writes.length > 0;
  const listHook = `use${name}List`;
  const recordHook = `use${name}Record`;
  const writesHook = `use${name}Writes`;
  const readsHook = `use${name}Reads`;
  const through = `${lowerFirst(name)}Reads`;
  const heardHook = `use${name}Heard`;
  const heldType = `${name}Held`;
  const questionType = `${name}ListQuestion`;
  const keys = `${lowerFirst(name)}Keys`;
  // Round everything here that is named after the resource. The module's
  // other names are its own and the same for every resource, and none is this.
  const cacheType = unusedName(
    CACHE_TYPE,
    [
      clientType,
      listHook,
      recordHook,
      writesHook,
      readsHook,
      through,
      heardHook,
      heldType,
      questionType,
      keys,
    ],
    () => CACHE_TYPE_APART,
  );
  // Only the ones this client's writes can be told: a list of every kind
  // there is would say of a resource with open routes that it can refuse a
  // caller, in a file somebody reads to learn what it does.
  const unstored = inOrder(writes.flatMap((call) => call.others)).filter((kind) =>
    UNSTORED.includes(kind),
  );
  // Whether any route of these asks who is calling. Where none does, nothing
  // here is written about a caller the routes do not know: there is no such
  // reply to act on.
  const refuses = [list, ...(read === undefined ? [] : [read]), ...writes].some((call) =>
    call.others.includes(UNKNOWN_CALLER),
  );
  // A hook's call of the client, with what it was answered looked at on its
  // way back where the routes can say they do not know the caller. A read
  // asked through `asked` is looked at there, where its key is known.
  const heard = (called: string): string =>
    refuses ? `${called}.then((reply) => answered(cache, reply))` : called;
  // What a read through the cache is answered where there is no answer of
  // the routes to hand back: that none came, in the client's own words,
  // where the method can say so. A method that cannot is left unanswered.
  // Nothing else is in its union that would not be taken for something the
  // routes said.
  const settles = (call: ListPageCall): boolean => call.others.includes(NO_ANSWER);
  const dropped = (call: ListPageCall): string => (settles(call) ? "calledOff" : "unanswered");
  const asks = [list, ...(read === undefined ? [] : [read])];
  const imported = [
    ...(reads ? ["skipToken"] : []),
    "isCancelledError",
    "useQuery",
    "useQueryClient",
  ];

  const content = `import { useMemo } from "react";
import { ${imported.join(", ")} } from ${quoted(LIBRARY)};
import type { ${cacheType === CACHE_TYPE ? CACHE_TYPE : `${CACHE_TYPE} as ${cacheType}`} } from ${quoted(LIBRARY)};
import type { ${clientType} } from ${quoted(input.client.from)};

// What the ${noun} routes answered, kept in the app's cache, which every
// generated page reads through: two pages that show one ${noun} are told one
// thing${when(tells, ",\n// and a write made on one is seen on the other")}.
//
// This is the one module here that names the library the cache is. A page's
// hook imports the hooks below and no library.
//
// The cache is the one the provider above the page holds (${DATA_PROVIDER},
// in the module beside the app's pages), and it is one caller's. It is in
// memory and is never stored: nothing here writes to anything a browser
// keeps. It saves no request: a page that is opened asks, and shows what was
// last answered while it does. It knows nothing of anybody else's write
// until it asks.

/** What a page of the list is asked for: what the client's \`${list.name}\` takes. */
export type ${questionType} = NonNullable<Parameters<${clientType}[${quoted(list.name)}]>[0]>;

/** What the client answers a page of the list with${when(reads, `, and one ${noun}, and what it takes for that one's key`)}. */
type ListReply = Awaited<ReturnType<${clientType}[${quoted(list.name)}]>>;
${when(
  reads,
  `type ReadReply = Awaited<ReturnType<${clientType}[${quoted(read?.name ?? "")}]>>;
type Key = Parameters<${clientType}[${quoted(read?.name ?? "")}]>[0];
`,
)}
/**
 * What the cache holds for one question: what the routes last answered it
 * with, whether they are being asked again, and how to ask them. A refusal
 * is an answer like any other and is held as one: it replaces what was held
 * before it.
 *
 * \`reply\` is \`undefined\` until the routes have answered, and again once the
 * cache was told to drop what it held: a reply that says the routes do not
 * know who is asking drops the answers held, of every resource. Nothing is
 * asked then, so \`asking\` is \`false\` with it until something calls
 * \`again\`. Two are not dropped: one that is being asked for (\`asking\`
 * is \`true\`, and the reply on its way takes its place), and one that is
 * itself that refusal.
 */
export type ${heldType}<Reply> = Readonly<{
  reply: Reply | undefined;
  asking: boolean;
  /** Asks the routes again, unless they are being asked already: one request then answers both. */
  again: () => void;
}>;

/** What every answer formation's pages keep is under: what a write makes stale. */
const EVERY = ["formation"] as const;

/**
 * What each answer is kept under. A page of the list by everything it was
 * asked for (where it starts, how long it is, what it is narrowed to, what it
 * is in order of), so that two questions are never given one answer${when(reads, `; a\n * ${noun} by its key, as text`)}.
 * For a screen of the project's own that has to name one.
 */
export const ${keys} = {
  list: (question: ${questionType}) => [...EVERY, ${quoted(slug)}, "list", question] as const,
${when(reads, `  record: (id: Key) => [...EVERY, ${quoted(slug)}, "record", String(id)] as const,\n`)}};
${when(
  reads,
  `
/** What a hook with no key to ask for is kept under: no ${noun}'s answer is there. */
const NO_RECORD = [...EVERY, ${quoted(slug)}, "no record"] as const;
`,
)}
/**
 * How every question here is asked.
 *
 * - \`staleTime\` and \`refetchOnMount\`: what is held is shown and asked for
 *   again whenever a hook comes to it. An answer is never taken for
 *   current, whatever the computer's clock says. The library tells a
 *   current answer by the time it arrived and the time now. With a
 *   \`staleTime\` of 0, an answer held when the clock is set back (corrected
 *   after sleep, or in a virtual machine) would count as current until the
 *   clock caught up, and be drawn with nothing asked.
 *   \`refetchOnMount: "always"\` is the library's own word for a hook drawn
 *   anew, and asks whatever the clock says. It has no such word for a hook
 *   that moves to another question while it is drawn (the next page of a
 *   list, another record): there it goes by \`staleTime\` alone. So
 *   \`staleTime\` is one that no clock satisfies: the library adds it to the
 *   time an answer arrived, takes the time now from that, and asks again
 *   where nothing is left. A negative \`staleTime\` is not in the library's
 *   documentation. Formation's own tests hold the version it is released
 *   against to this, with the clock set back.
 * - \`gcTime\`: an answer no page shows is dropped five minutes after the last
 *   page that showed it went away.
 * - \`retry\`, and the two after it: nothing is asked again because a request
 *   failed, the window was looked at or the network came back. Every request
 *   is one a page asked for, so the service's record of who read what is a
 *   record of that.
 * - \`networkMode\`: a request is sent whatever the browser says of the
 *   network, and the client answers \`unreachable\` where it went nowhere.
 *   Left to the library, a page would wait for a network that is not there.
 * - \`structuralSharing\`: each answer is the object the client gave. The
 *   library would otherwise hand back the one before it where the two hold
 *   the same, and a page could not tell that it had been answered again.
 */
const ASKED = {
  staleTime: Number.NEGATIVE_INFINITY,
  refetchOnMount: "always",
  gcTime: 5 * 60_000,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  networkMode: "always",
  structuralSharing: false,
} as const;
${when(
  refuses,
  `
/**
 * Whether what a question holds is itself the reply that says the routes do
 * not know who is asking. Nothing of anybody's is in such a one.
 */
const unknownCaller = (held: unknown): boolean =>
  typeof held === "object" &&
  held !== null &&
  "kind" in held &&
  held.kind === ${quoted(UNKNOWN_CALLER)};

/**
 * A reply, handed on as it came, and what one that says the routes do not
 * know who is asking does on its way: the answers held are dropped.
 *
 * Those answers were given to somebody the routes knew. Whoever is asking now
 * is not known to be them, so nothing given before is drawn from here again.
 * The app is expected to stop drawing pages when a sign-in runs out, and a
 * cache no page is drawn under is emptied by its provider. This does not wait
 * for that, and holds where an app goes on drawing.
 *
 * Dropped in one of two ways, by whether a hook is reading the question.
 *
 * - One no hook is reading is taken out, with what it holds, whether it is
 *   being asked or not. One that is being asked has its request called off:
 *   left going, a write that calls it off later would have the library put
 *   back what was held before, with no page there to have it asked again.
 *   A read that was waiting on it through \`asked\` is told that no answer
 *   came. \`answering\` is spared while it is asked: it is the question this
 *   reply is the answer to, and \`asked\` is waiting to hand the reply on.
 * - One a hook is reading, and that is not being asked, is emptied where it
 *   is, and the hook stays on it. Taken out, the hook would be left reading
 *   a question the cache no longer has. No write would reach it again, and
 *   its next render would put the question back and ask it: two such hooks
 *   in one component then ask in turn without end, each request refused and
 *   each a line in the service's record of who read what.
 *
 * Two a hook is reading are left as they are.
 *
 * - One a hook is reading that already holds this refusal. It holds nothing
 *   of anybody's, and its page may not have been drawn with it yet: emptied,
 *   a page that was refused a moment before this reply would say nothing of
 *   it, and wait for an answer nobody asked for.
 * - One a hook is reading that is being asked. Its own reply takes the place
 *   of what it holds, and until that comes its page draws what it held, as
 *   it was doing before this reply. So does a page that opens on it in that
 *   time. A write that calls its request off has the library put back what
 *   was held. Where a hook is still reading it, the same write has it asked
 *   again at once. Where its page has gone, the write takes it out
 *   (\`told\`). So what it held goes with the answer to a request, or with
 *   the question, and is never left at rest.
 *
 * Nothing here asks anything. A hook whose answer was emptied says that
 * nothing is held and nothing is being asked, and is asked again by the next
 * write that is told, or when its page asks.
 */
const answered = <Reply extends Readonly<{ kind: string }>>(
  cache: ${cacheType},
  reply: Reply,
  answering?: readonly unknown[],
): Reply => {
  if (reply.kind === ${quoted(UNKNOWN_CALLER)}) {
    const questions = cache.getQueryCache();
    const spared =
      answering === undefined ? undefined : questions.find({ queryKey: answering, exact: true });

    cache.removeQueries({
      queryKey: EVERY,
      predicate: (query) =>
        query.getObserversCount() === 0 &&
        (query !== spared || query.state.fetchStatus === "idle"),
    });
    // What is left of them at rest is being read by something.
    questions
      .findAll({ queryKey: EVERY, fetchStatus: "idle" })
      .filter((query) => !unknownCaller(query.state.data))
      .forEach((query) => query.reset());
  }

  return reply;
};
`,
)}${when(
    asks.some(settles),
    `
/**
 * What a read asked through the cache is answered where there is no answer
 * of the routes to hand back, with why (\`cause\`). It is the client's own
 * reply for a request that came to nothing. Nothing the routes said is in
 * it, so code that awaits a read finishes, and is handed nothing that was
 * the last caller's.
 */
const calledOff = (
  cause: string,
): Promise<Readonly<{ kind: ${quoted(NO_ANSWER)}; cause: string }>> =>
  Promise.resolve({ kind: ${quoted(NO_ANSWER)}, cause });
`,
  )}${when(
    !asks.every(settles),
    `
/**
 * What a read asked through the cache comes to where there is no answer of
 * the routes to hand back, and the client's method has no reply that says a
 * request came to nothing: it is not answered at all. Code that awaits such
 * a read has to be able to be left waiting.
 */
const unanswered = (): Promise<never> => new Promise(() => undefined);
`,
  )}
/**
 * Why a read asked through the cache was handed no answer of the routes: the
 * cache was emptied, or told to drop what it held, while they were being
 * asked.
 */
const DROPPED =
  "The cache this was asked through was emptied, or told to drop what it held, so its answer was dropped.";

/** And why where the cache asked the routes nothing at all. */
const UNASKED =
  "The cache asked the routes nothing for this, and what it held is no answer to hand back.";

/**
 * Asks the routes through the cache, for a read that is not drawn from what
 * the cache holds: a form that opens on a ${noun} as it is now, or the page
 * of another resource that shows these by what they are called.
 *
 * The routes are asked every time, and what is held is never handed back in
 * place of asking. What is held under the key is marked as no longer current
 * first, which is the library's own way to have \`fetchQuery\` ask whatever
 * the computer's clock says of how old an answer is. A question that is on
 * its way already is joined, so two pages that ask the same thing at once
 * send one request, and the answer is kept where a page that shows it will
 * find it.
 *
 * Two things can end a request before it is answered, and they are told apart
 * by what the cache holds afterwards.
 *
 * - A write called it off (\`told\`). The library then hands back what was held
 *   before, which is the answer the write made stale, or nothing. Neither is
 *   an answer, so the routes are asked again: what was held is known not to
 *   be new because the count of answers under the key has not moved.
 * - The cache was emptied, because whoever it was for is no longer who is
 *   looking, or the question was taken out of it, because the routes said
 *   they do not know who is asking. Nothing is asked again, and what the
 *   routes then answer is handed to nobody: an answer for the last caller is
 *   nobody's to be given now. The read comes to \`none\` in its place, which
 *   is no answer of the routes. The same where the answer came and is not
 *   what the cache keeps under the key by the time it is looked at: emptied
 *   as it arrived, or told to drop what it held.
 *
 * And it asks again only where the routes were being asked (\`asking\`). Were
 * the library ever to hand back what it held with no request made, asking
 * again would get the same thing in the same turn of the loop, without end,
 * and nothing else in the tab would run. The read comes to \`none\` then too.
 */
const asked = <Reply${when(refuses, " extends Readonly<{ kind: string }>")}>(
  cache: ${cacheType},
  queryKey: readonly unknown[],
  ask: () => Promise<Reply>,
  none: (cause: string) => Promise<Reply>,
): Promise<Reply> => {
  const before = cache.getQueryState(queryKey)?.dataUpdateCount ?? 0;

  void cache.invalidateQueries({ queryKey, exact: true, refetchType: "none" });

  const answer = cache.fetchQuery({
    ...ASKED,
    queryKey,
    queryFn: ${refuses ? "() => ask().then((reply) => answered(cache, reply, queryKey))" : "ask"},
  });
  // Whether the routes are being asked for this, by the request just made
  // or by one it joined. Read before anything can have been answered.
  const asking = (cache.getQueryState(queryKey)?.fetchStatus ?? "idle") !== "idle";

  return answer.then(
    (reply) => {
      const kept = cache.getQueryState(queryKey);

      return kept?.data !== reply
        ? none(DROPPED)
        : kept.dataUpdateCount !== before
          ? reply
          : asking
            ? asked(cache, queryKey, ask, none)
            : none(UNASKED);
    },
    (cause: unknown) =>
      !isCancelledError(cause)
        ? Promise.reject(cause)
        : cause.silent === true
          ? none(DROPPED)
          : asking
            ? asked(cache, queryKey, ask, none)
            : none(UNASKED),
  );
};

/**
 * A page of the list, as the cache holds it. The client is the one that is
 * asked, and is not part of what the answer is kept under: the cache is one
 * caller's, and that caller's clients of these routes ask the same routes.
 */
export const ${listHook} = (
  client: ${clientType},
  question: ${questionType},
): ${heldType}<ListReply> => {
${when(refuses, "  const cache = useQueryClient();\n")}  const query = useQuery({
    ...ASKED,
    queryKey: ${keys}.list(question),
    // Every reply is the answer, a refusal among them. The client rejects
    // nothing, so nothing here throws: thrown, a refusal would leave what
    // was held before it in place of what the routes now say.
    queryFn: () => ${heard(`client.${list.name}(question)`)},
  });

  return {
    reply: query.data,
    asking: query.isFetching,
    again: () => void query.refetch({ cancelRefetch: false }),
  };
};
${when(
  reads,
  `
/**
 * One ${noun}, as the cache holds it, by its key. With no key nothing is asked
 * and nothing is held: for a page whose address has text in it that is no key.
 *
 * It is not what an edit learns its version from. A version is asked of the
 * routes as the form opens (${readsHook}), and never taken from what is held
 * here: one that was held could be the version before somebody else's change,
 * and a save that named it would be told so only after the form was filled in.
 */
export const ${recordHook} = (
  client: ${clientType},
  id: Key | undefined,
): ${heldType}<ReadReply> => {
${when(refuses, "  const cache = useQueryClient();\n")}  const query = useQuery({
    ...ASKED,
    queryKey: id === undefined ? NO_RECORD : ${keys}.record(id),
    // As for the list: a ${noun} that is not there any more is an answer, and
    // replaces the one that was.
    queryFn: id === undefined ? skipToken : () => ${heard(`client.${read?.name ?? ""}(id)`)},
  });

  return {
    reply: id === undefined ? undefined : query.data,
    asking: query.isFetching,
    again: () => {
      if (id !== undefined) void query.refetch({ cancelRefetch: false });
    },
  };
};
`,
)}
/**
 * The client, with each read asked of the routes through the cache (see
 * \`asked\`) and everything else as it was. For where no hook can be called:
 * the module of pages hands a page the clients of the resources its records
 * point at, and makes them with this. A file of the list to save and a list
 * that is followed are not answers a page keeps, and go as they went.
 */
export const ${through} = (cache: ${cacheType}, client: ${clientType}): ${clientType} => ({
  ...client,
  ${list.name}: (question) =>
    asked(
      cache,
      ${keys}.list(question ?? {}),
      () => client.${list.name}(question),
      ${dropped(list)},
    ),
${
  read === undefined
    ? ""
    : `  ${read.name}: (id) =>
    asked(cache, ${keys}.record(id), () => client.${read.name}(id), ${dropped(read)}),
`
}});

/**
 * The same, for a page under the provider: the client it was handed, with
 * its reads asked through that provider's cache.
 */
export const ${readsHook} = (client: ${clientType}): ${clientType} => {
  const cache = useQueryClient();

  return useMemo(() => ${through}(cache, client), [cache, client]);
};
${when(
  tells,
  `
/**
 * The replies a write is given before anything was stored. After one of them
 * the cache is as true as it was, and nothing is asked for again: a form
 * filled in wrongly does not have every list on screen read again. Any other
 * reply tells the cache, the ones no route chose among them (the write may
 * have been made), and so does a kind this list has never heard of.
 */
const UNSTORED: readonly string[] = [${unstored.map(quoted).join(", ")}];

/**
 * Tells the cache that something was written, and names what that makes
 * stale: every answer formation's pages keep (\`EVERY\`). Each one a page is
 * showing is asked for again, and the rest when a page next shows them.
 *
 * All of them and not this resource's alone. What a caller is given of one
 * resource can turn on a record of another: a rule may go through the record
 * something points at, and a page shows the record it points at by what that
 * record is called. Which do is not written down a second time here, and the
 * side to be wrong on is asking once too often.
 *
 * What is on its way is called off first. A request that left before the
 * write can be answered with things as they were, and the library takes the
 * answer to a question it had no answer for as current, whatever was said
 * since. Called off, it is asked again.
 *
 * Called off, a question is put back as it was before it was asked: with the
 * answer the write has just made stale, where it held one. For a question a
 * hook is reading that is right, since it is asked again below and its page
 * draws the old answer until the new one is in. A question no hook is
 * reading is asked by nothing, so what was put back would stay, to be drawn
 * by the next page that opens on it. Such a one is taken out, with what it
 * holds (\`unread\`). A read that was waiting on one through \`asked\` asks
 * again for itself, as it does when any request of its own is called off.${when(
   refuses,
   `
 *
 * That is also what keeps the word \`answered\` gives of a question it left
 * being asked for a hook: once its page has gone, a write that calls it off
 * cannot put back what it held.`,
 )}
 *
 * It settles once that is under way, and not once the answers are in: whoever
 * wrote is told what came of the write, and the pages catch up behind it.
 */
const told = async (cache: ${cacheType}): Promise<void> => {
  // Noted before they are called off: after it nothing says which of the
  // questions at rest were being asked.
  const unread = cache
    .getQueryCache()
    .findAll({ queryKey: EVERY, fetchStatus: "fetching" })
    .filter((query) => query.getObserversCount() === 0);

  await cache.cancelQueries({ queryKey: EVERY });
  // Not one a hook has come to since, nor one that is being asked again
  // already: each of those is answered anew.
  cache.removeQueries({
    queryKey: EVERY,
    fetchStatus: "idle",
    predicate: (query) => unread.includes(query) && query.getObserversCount() === 0,
  });
  void cache.invalidateQueries({ queryKey: EVERY });
};

/**
 * A method that writes, with the cache told when it did. The reply is handed
 * back as it came and is kept nowhere: what a write is answered with is not
 * an answer to a read, since a caller may create what they may not then read.
 */
const telling =
  <Sent extends readonly unknown[], Reply extends Readonly<{ kind: string }>>(
    cache: ${cacheType},
    write: (...sent: Sent) => Promise<Reply>,
  ) =>
  async (...sent: Sent): Promise<Reply> => {
    const reply = ${refuses ? "answered(cache, await write(...sent))" : "await write(...sent)"};

    if (!UNSTORED.includes(reply.kind)) await told(cache);

    return reply;
  };

/**
 * The client, with every method that writes telling the cache. Whatever is
 * written through it is seen by every page under the same provider. Written
 * through the client it was made from, a page learns of it when it next asks.
 * Nothing is queued or kept: a write is made once, when it is called.
 */
export const ${writesHook} = (client: ${clientType}): ${clientType} => {
  const cache = useQueryClient();

  return useMemo(
    () => ({
      ...client,
${writes.map((call) => `      ${call.name}: telling(cache, client.${call.name}),`).join("\n")}
    }),
    [cache, client],
  );
};
`,
)}${when(
    follow !== undefined,
    `
/**
 * The client, with what is followed through it told to the cache: each record
 * that comes${when(input.client.changes === true, ", new or changed,")} marks what the cache holds as no longer current.
 *
 * Marked, and not written into what is held. A page of a list is a place in it,
 * an order, a filter and a total, all of them the routes' to work out, and the
 * record arrives with none of that, nor with the version its own page saves
 * under. Written in, it would be shown where the routes do not have it.
 *
 * And marked with nothing asked for again. A list on screen would otherwise
 * move under whoever is reading it, at a moment that is somebody else's, and
 * each record written would be a request from every tab that is open. Its page
 * says that there is something new, and asks when it is told to. Whatever is
 * drawn next asks the routes as it always does, and a question of the project's
 * own that goes by how old an answer is does not take this one for current.
 */
export const ${heardHook} = (client: ${clientType}): ${clientType} => {
  const cache = useQueryClient();

  return useMemo(
    () => ({
      ...client,
${when(refuses, `      ${list.name}: (question) => ${heard(`client.${list.name}(question)`)},\n`)}      ${follow?.name ?? ""}: (query, onEvent, signal) =>
        ${heard(`client
          .${follow?.name ?? ""}(
            query,
            (event) => {
              if (${input.client.changes === true ? 'event.kind !== "current"' : 'event.kind === "record"'}) {
                void cache.invalidateQueries({ queryKey: EVERY, refetchType: "none" });
              }

              return onEvent(event);
            },
            signal,
          )`)},
    }),
    [cache, client],
  );
};
`,
  )}`;

  return {
    binding: {
      module: QUERIES_MODULE,
      list: listHook,
      ...(reads ? { record: recordHook } : {}),
      ...(tells ? { writes: writesHook } : {}),
      reads: readsHook,
      through,
      ...(follow === undefined ? {} : { heard: heardHook }),
    },
    file: { path: `${QUERIES_MODULE}.ts`, content },
  };
};

export type DataProviderInput = Readonly<{
  /** The module that lists the app's pages, as this module imports it: `./pages`. */
  pages: string;
}>;

/**
 * The app's module: the provider every generated page is drawn under, and
 * the rule for whose a cache is. Its text, not yet formatted.
 *
 * It imports types alone from the module of pages, which imports the
 * provider from it: neither loads the other when the app runs.
 */
export const emitDataProvider = (
  input: DataProviderInput,
): string => `import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from ${quoted(LIBRARY)};

import type { Api, Viewer } from ${quoted(input.pages)};

// The cache the generated pages keep answers in, and whose it is. Generated:
// \`formation sync\` rewrites it. Every page in the module beside this one is
// drawn under the provider below, and a screen of the project's own that
// draws generated pages, or reads through a resource's \`queries\` module,
// wraps itself in the same one.
//
// A cache is one caller's. It holds what the routes answered that caller,
// and the routes are what decides what anybody may see: nothing here does.
// So what one person was answered must never be drawn for the next, and the
// rules below are what see to that:
//
// - a cache is found by who is looking and by what the app sends requests
//   with, and one that is found for somebody new is empty (${DATA_CACHE});
// - a cache no page is drawn under is emptied: signing out, a sign-in that
//   ran out and a new token all stop the pages being drawn under it
//   (${DATA_PROVIDER});
// - emptying a cache calls off what was on its way for it, and what then
//   arrives is dropped;
// - what a cache holds is drawn only while the routes are asked, and what
//   acts on a row of a list is withheld meanwhile (each resource's pages);
// - a reply that says the routes do not know who is asking drops what the
//   cache holds. An answer a page on screen is being asked again for is
//   left to the reply on its way, and goes with it (each resource's
//   \`queries\` module);
// - nothing held is taken for current, whatever the computer's clock says:
//   a page that comes to a question has the routes asked.
//
// It is in memory and is never stored: nothing here writes to anything a
// browser keeps, and a reload starts with nothing. It is read by nothing but
// the pages.
//
// Who is looking is what the app says (\`viewer\`), and that is all this can
// go by. An app that goes on sending as somebody else under the same
// \`viewer\` and the same \`fetch\` has told this nothing. A page it then opens
// is drawn what the cache holds, which the last caller was answered, for as
// long as the routes take to answer it and no longer: what was held goes
// when they answer, whatever they answer.

export type DataProviderProps = Readonly<{
  /** How the pages under this reach the API. */
  api: Api;
  /** Who is looking. */
  viewer: Viewer;
  children: ReactNode;
}>;

/** A cache, and whose it is: where the API is and who is looking, as text. */
type Kept = Readonly<{ whose: string; cache: QueryClient }>;

/**
 * The cache of each \`fetch\` the app sends requests with. By the function and
 * not in a component, so that two pages drawn apart share one. Weakly, so
 * that a \`fetch\` the app has let go of takes its cache with it.
 *
 * Its \`set\` below is one of the few things this module does to something
 * that outlives a render. Each is there because a cache has to.
 */
const kept = new WeakMap<Api["fetch"], Kept>();

/**
 * How many providers are drawing with each cache at this moment. Weakly, as
 * above: a count is of no use once its cache is gone.
 */
const drawing = new WeakMap<QueryClient, number>();

/**
 * Who a cache is for. The address, since two APIs give two answers, and
 * everything the routes decide by: the name they know the viewer by and the
 * roles they hold. Spelled out and not the viewer as it came, so that two
 * objects that say the same are the same.
 */
const whoseOf = (api: Api, viewer: Viewer): string =>
  JSON.stringify([api.url, viewer.kind === "signed-in" ? [viewer.subject, viewer.roles] : null]);

/**
 * The cache for whoever is looking: the one this \`fetch\` has, where it is
 * theirs, and otherwise a new and empty one.
 *
 * A new sign-in is not always a new \`fetch\`. An app that reads a client
 * certificate sends every request with the same function whoever holds the
 * card, so a cache found by the function alone would draw the last person's
 * records for the next. It is held with whose it is, and where that has
 * changed the old one is emptied before it is let go of: a page still drawn
 * from it has nothing left to draw.
 */
export const ${DATA_CACHE} = (api: Api, viewer: Viewer): QueryClient => {
  const whose = whoseOf(api, viewer);
  const held = kept.get(api.fetch);

  if (held?.whose === whose) return held.cache;

  // The last caller's answers, dropped, with whatever was on its way for them.
  held?.cache.clear();

  // The library's only way in: a cache is made with \`new\`.
  // With no settings of its own. How a question is asked is said where it is
  // asked, in each resource's \`queries\` module, so that a page drawn under
  // some other provider is asked the same way.
  const cache = new QueryClient();

  kept.set(api.fetch, { whose, cache });

  return cache;
};

/**
 * Draws what is under it with the cache of whoever is looking.
 *
 * When the cache is another one (somebody else is looking, or the app sends
 * with another \`fetch\`), everything under this is drawn from nothing. A hook
 * of the library keeps the cache it first saw for as long as its component
 * is drawn, and a page holds the rows it last showed in state of its own:
 * left drawn, it would go on showing the last caller's. \`turn\` counts the
 * caches this provider has drawn with, and is what tells React to start the
 * pages again.
 *
 * And a cache that no provider draws with any more is emptied. That is what
 * ties what is held to the session: an app that stops drawing its pages when
 * somebody signs out, or when the routes stop taking their sign-in, has
 * nothing of theirs left in memory once it has. Going from one page to the
 * next is not that. The page that goes and the page that comes are counted
 * in one turn, and the cache is looked at after both.
 */
export const ${DATA_PROVIDER} = ({ api, viewer, children }: DataProviderProps): ReactElement => {
  const cache = ${DATA_CACHE}(api, viewer);
  const [drawn, setDrawn] = useState({ cache, turn: 0 });
  const turn = drawn.cache === cache ? drawn.turn : drawn.turn + 1;

  // Kept for the next render as this one finds it, which is how React has a
  // component remember what it was last handed.
  if (drawn.cache !== cache) setDrawn({ cache, turn });

  useEffect(() => {
    drawing.set(cache, (drawing.get(cache) ?? 0) + 1);

    return () => {
      const left = (drawing.get(cache) ?? 1) - 1;

      drawing.set(cache, left);

      // Not at once: see above. React takes away what is going and draws
      // what is coming before anything queued here runs.
      if (left === 0) {
        queueMicrotask(() => {
          if ((drawing.get(cache) ?? 0) === 0) cache.clear();
        });
      }
    };
  }, [cache]);

  return (
    <QueryClientProvider key={turn} client={cache}>
      {children}
    </QueryClientProvider>
  );
};
`;
