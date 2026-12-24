import type { GeneratedFile } from "@formationjs/core";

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
 *   list, one for a record, and its client with every write told to the
 *   cache. A page's own hook imports those and no library, so the page is one
 *   text whichever library the cache is.
 * - one for the app (`emitDataProvider`), beside the module that lists its
 *   pages: the provider those hooks find their cache through, and the rule
 *   for whose a cache is.
 *
 * Text and not a tree, as a page's hook is, and for its reason.
 *
 * The library is imported by what is generated and by nothing here: this
 * package writes the words `@tanstack/react-query` and does not depend on it.
 */

/** The package the two modules import. */
const LIBRARY = "@tanstack/react-query";

/** The module of one resource's hooks, in its folder, without extension. */
export const QUERIES_MODULE = "queries";

/** The provider's name, in the module beside the app's pages. */
export const DATA_PROVIDER = "DataProvider";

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
const UNSTORED: readonly string[] = [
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
}>;

export type Queries = Readonly<{
  binding: QueriesBinding;
  /** The module, its path relative to the resource's folder. Unformatted. */
  file: GeneratedFile;
}>;

const when = (test: boolean, text: string): string => (test ? text : "");

/** `PurchaseOrder` as a name that starts small: `purchaseOrder`. */
const lowerFirst = (name: string): string => `${name.charAt(0).toLowerCase()}${name.slice(1)}`;

/**
 * One resource's module: what its routes answered, kept, and the three hooks
 * a page reads and writes through.
 */
export const emitQueries = (input: QueriesInput): Queries => {
  const { name, noun, slug } = input;
  const { list, read, writes, type: clientType } = input.client;
  const reads = read !== undefined;
  const tells = writes.length > 0;
  const listHook = `use${name}List`;
  const recordHook = `use${name}Record`;
  const writesHook = `use${name}Writes`;
  const heldType = `${name}Held`;
  const questionType = `${name}ListQuestion`;
  const keys = `${lowerFirst(name)}Keys`;
  // Only the ones this client's writes can be told: a list of every kind
  // there is would say of a resource with open routes that it can refuse a
  // caller, in a file somebody reads to learn what it does.
  const unstored = inOrder(writes.flatMap((call) => call.others)).filter((kind) =>
    UNSTORED.includes(kind),
  );
  const imported = [
    ...(reads ? ["skipToken"] : []),
    "useQuery",
    ...(tells ? ["useQueryClient"] : []),
  ];

  const content = `${when(tells, 'import { useMemo } from "react";\n')}import { ${imported.join(", ")} } from ${quoted(LIBRARY)};
${when(tells, `import type { QueryClient } from ${quoted(LIBRARY)};\n`)}import type { ${clientType} } from ${quoted(input.client.from)};

// What the ${noun} routes answered, kept in the app's cache, which every
// generated page reads through: two pages that show one ${noun} are told one
// thing${when(tells, ",\n// and a write made on one is seen on the other")}.
//
// This is the one module here that names the library the cache is. A page's
// hook imports the hooks below and no library.
//
// The cache is the one the provider above the page holds (${DATA_PROVIDER},
// in the module beside the app's pages), and it is one caller's. It is in
// memory and is never stored. It saves no request: a page that is opened
// asks, and shows what was last answered while it does. It knows nothing of
// anybody else's write until it asks.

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
 * with (\`undefined\` until they have), whether they are being asked again,
 * and how to ask them. A refusal is an answer like any other and is held as
 * one: it replaces what was held before it.
 */
export type ${heldType}<Reply> = Readonly<{
  reply: Reply | undefined;
  asking: boolean;
  /** Asks the routes again, unless they are being asked already: one request then answers both. */
  again: () => void;
}>;

/** What every answer formation's pages keep is under${when(tells, ": what a write makes stale")}. */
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
 * - \`staleTime\`: what is held is shown and asked for again whenever a page
 *   that shows it is opened. An answer is never taken for current.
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
  staleTime: 0,
  gcTime: 5 * 60_000,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  networkMode: "always",
  structuralSharing: false,
} as const;

/**
 * A page of the list, as the cache holds it. The client is the one that is
 * asked, and is not part of what the answer is kept under: the cache is one
 * caller's, and that caller's clients of these routes ask the same routes.
 */
export const ${listHook} = (
  client: ${clientType},
  question: ${questionType},
): ${heldType}<ListReply> => {
  const query = useQuery({
    ...ASKED,
    queryKey: ${keys}.list(question),
    // Every reply is the answer, a refusal among them. The client rejects
    // nothing, so nothing here throws: thrown, a refusal would leave what
    // was held before it in place of what the routes now say.
    queryFn: () => client.${list.name}(question),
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
 * It is not what an edit learns its version from. A version is read from the
 * routes as the form opens, and never from here: one that was held could be
 * the version before somebody else's change, and a save that named it would
 * be told so only after the form was filled in.
 */
export const ${recordHook} = (
  client: ${clientType},
  id: Key | undefined,
): ${heldType}<ReadReply> => {
  const query = useQuery({
    ...ASKED,
    queryKey: id === undefined ? NO_RECORD : ${keys}.record(id),
    // As for the list: a ${noun} that is not there any more is an answer, and
    // replaces the one that was.
    queryFn: id === undefined ? skipToken : () => client.${read?.name ?? ""}(id),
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
)}${when(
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
 * Tells the cache that something was written: every answer formation's pages
 * keep is stale. Each one a page is showing is asked for again, and the rest
 * when a page next shows them. All of them and not this resource's alone: a
 * record of another resource may show this one by its label, and which do is
 * not written down a second time here.
 *
 * What is on its way is called off first. A request that left before the
 * write can be answered with things as they were, and the library takes the
 * answer to a question it had no answer for as current, whatever was said
 * since. Called off, it is asked again.
 *
 * It settles once that is under way, and not once the answers are in: whoever
 * wrote is told what came of the write, and the pages catch up behind it.
 */
const told = async (cache: QueryClient): Promise<void> => {
  await cache.cancelQueries({ queryKey: EVERY });
  void cache.invalidateQueries({ queryKey: EVERY });
};

/**
 * A method that writes, with the cache told when it did. The reply is handed
 * back as it came and is kept nowhere: what a write is answered with is not
 * an answer to a read, since a caller may create what they may not then read.
 */
const telling =
  <Sent extends readonly unknown[], Reply extends Readonly<{ kind: string }>>(
    cache: QueryClient,
    write: (...sent: Sent) => Promise<Reply>,
  ) =>
  async (...sent: Sent): Promise<Reply> => {
    const reply = await write(...sent);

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
  )}`;

  return {
    binding: {
      module: QUERIES_MODULE,
      list: listHook,
      ...(reads ? { record: recordHook } : {}),
      ...(tells ? { writes: writesHook } : {}),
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
): string => `import { useState } from "react";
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
// rule below is what sees to that. It is in memory, is never stored, and is
// read by nothing but the pages.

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
 * Its \`set\` below is one of three things this module does to something that
 * outlives a render. Each is there because a cache has to.
 */
const kept = new WeakMap<Api["fetch"], Kept>();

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
const cacheOf = (api: Api, viewer: Viewer): QueryClient => {
  const whose = whoseOf(api, viewer);
  const held = kept.get(api.fetch);

  if (held?.whose === whose) return held.cache;

  // The second: the last caller's answers, dropped.
  held?.cache.clear();

  // The third, and the library's only way in: a cache is made with \`new\`.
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
 */
export const ${DATA_PROVIDER} = ({ api, viewer, children }: DataProviderProps): ReactElement => {
  const cache = cacheOf(api, viewer);
  const [drawn, setDrawn] = useState({ cache, turn: 0 });
  const turn = drawn.cache === cache ? drawn.turn : drawn.turn + 1;

  // Kept for the next render as this one finds it, which is how React has a
  // component remember what it was last handed.
  if (drawn.cache !== cache) setDrawn({ cache, turn });

  return (
    <QueryClientProvider key={turn} client={cache}>
      {children}
    </QueryClientProvider>
  );
};
`;
