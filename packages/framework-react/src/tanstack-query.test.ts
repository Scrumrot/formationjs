import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { ListPageCall } from "./list-page.js";
import { saidTwice } from "./said-twice.test-kit.js";
import type { QueriesInput } from "./tanstack-query.js";
import { emitDataProvider, emitQueries } from "./tanstack-query.js";

/**
 * The two modules of a data layer written for TanStack Query, as text and as
 * what that text does when it is run.
 *
 * The library is not what is tested here: what it does with a cache is its
 * own to prove, and what these modules do with the library itself is held in
 * `examples/golden/src/data-layer.test.tsx`, where it is installed. What is
 * pinned here is what these modules ask of it. Each is compiled and run
 * against a stand-in that records what it was asked, so that "every write
 * tells the cache" is a write made and the cache seen to be told, and not a
 * sentence found in a file.
 */

const FAILURES = ["unreachable", "unexpected"];

const call = (name: string, done: string, others: readonly string[] = []): ListPageCall => ({
  name,
  done,
  others: [...others, ...FAILURES],
});

/** A client with every method one can have: two that read, five that write. */
// Held to the type and not given it: given it, `read` may be missing, and a
// client made of this one's `read` would be handed `undefined` for it.
const everything = {
  from: "./client",
  type: "VisitClient",
  list: call("list", "ok", ["unauthenticated", "invalid"]),
  read: call("read", "found", ["unauthenticated", "not_found"]),
  writes: [
    call("create", "created", ["unauthenticated", "forbidden", "invalid", "too_large"]),
    call("createFromCsv", "ok", ["invalid", "malformed", "too_large"]),
    call("update", "replaced", ["invalid", "not_found", "conflict", "changed"]),
    call("revise", "revised", ["invalid", "not_found", "changed"]),
    call("remove", "removed", ["not_found"]),
  ],
} satisfies QueriesInput["client"];

/** A client that lists and does nothing else. */
const listed: QueriesInput["client"] = {
  from: "./client",
  type: "VisitClient",
  list: call("list", "ok"),
  writes: [],
};

const input = (client: QueriesInput["client"] = everything): QueriesInput => ({
  name: "Visit",
  noun: "visit",
  slug: "visits",
  client,
});

const written = (client?: QueriesInput["client"]): string =>
  emitQueries(input(client)).file.content;

const syntaxErrors = (source: string, fileName: string): readonly string[] =>
  (
    ts.transpileModule(source, {
      fileName,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).diagnostics ?? []
  ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

/** Every module a text imports, each once, in the order it first does. */
const importedBy = (source: string): readonly string[] => [
  ...new Set(
    [...source.matchAll(/^import [^;]*? from "([^"]+)";$/gm)].flatMap(([, from]) =>
      from === undefined ? [] : [from],
    ),
  ),
];

/**
 * A module's text, compiled and run with these in place of what it imports.
 * What it exports is handed back. A module it imports only types from is not
 * asked for, since the compiler drops such an import.
 */
const run = (
  source: string,
  fileName: string,
  modules: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const script = ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exported: Record<string, unknown> = {};
  const required = (name: string): unknown => {
    if (!(name in modules)) throw new Error(`Nothing stands in for "${name}".`);

    return modules[name];
  };

  new Function("require", "exports", script)(required, exported);

  return exported;
};

// ---- The resource's module ---------------------------------------------------

/** What the library's cache was asked to do, in the order it was asked. */
type Told = readonly Readonly<{
  did: "cancel" | "invalidate" | "remove" | "empty" | "fetch";
  key?: unknown;
  /**
   * Of an emptying: which of the answers under the key, by whether they are
   * being asked for. Of an invalidating that says so: which of them to ask
   * again.
   */
  only?: unknown;
  /** Of an invalidating: whether it is of that one key and no other under it. */
  exact?: unknown;
  /** Of a removal, the answers it took out. Of an emptying, the answer emptied. */
  what?: unknown;
}>[];

type Status = "idle" | "fetching";

type Question = Readonly<{
  name: string;
  getObserversCount: () => number;
  state: Readonly<{ fetchStatus: Status; data: unknown }>;
  /** Empties it where it is. */
  reset: () => void;
}>;

/** A question as it is before a cache holds it: what it is, and nothing it can be told. */
type Kind = Readonly<{ name: string; readers: number; fetchStatus: Status; data: unknown }>;

const question = (name: string, readers: number, fetchStatus: Status, data: unknown): Kind => ({
  name,
  readers,
  fetchStatus,
  data,
});

/** The name of the question a read through the cache is being answered for. */
const ANSWERING = "the question this reply answers";

/**
 * What the stand-in's cache holds under every key: each kind of question a
 * reply that says the caller is not known has to do something about, or leave.
 * The last is the one a read asked through the cache (`asked`) is waiting on,
 * as it is while its reply is on its way back (`answering`).
 */
const held = (answering: Status): readonly Kind[] => [
  question("read by a hook", 1, "idle", { kind: "ok" }),
  question("read by nothing", 0, "idle", { kind: "ok" }),
  question("read by a hook, and holding this refusal", 1, "idle", { kind: "unauthenticated" }),
  question("read by a hook, and being asked", 1, "fetching", { kind: "ok" }),
  question("read by nothing, and being asked", 0, "fetching", { kind: "ok" }),
  question(ANSWERING, 0, answering, { kind: "ok" }),
];

/**
 * How the stand-in's cache answers a read asked through it, where a test
 * says: what the nth request (from 1) settles as, and how many answers the
 * cache says it has under the key once n requests have been made. Left out,
 * each request is answered by its own question and counted. `holding` is
 * what the cache says it keeps under the key, given what the last request
 * settled with: left out, that. `requesting` is whether the cache says the
 * routes are being asked under the key once a read was asked of it: left out,
 * they are, as when it made a request or joined one. `answering` is whether
 * the question a read through the cache waits on is still being asked when
 * its reply comes back: left out, it is.
 */
type Script = Readonly<{
  fetching?: (ask: () => Promise<unknown>, nth: number) => Promise<unknown>;
  counting?: (nth: number) => number | undefined;
  holding?: (settled: unknown) => unknown;
  requesting?: boolean;
  answering?: Status;
}>;

/** What the library rejects with when a request is called off, as far as it is read. */
const calledOff = (silent: boolean): Readonly<{ calledOff: true; silent: boolean }> => ({
  calledOff: true,
  silent,
});

type Asked = Readonly<{
  queryKey: readonly unknown[];
  queryFn: unknown;
  [option: string]: unknown;
}>;

/**
 * The library, as far as a resource's module asks anything of it: a query
 * that hands back what it was told to, and a cache that writes down what it
 * was asked to do.
 */
const library = (
  answered: Readonly<{ data?: unknown; isFetching?: boolean }> = {},
  script: Script = {},
): Readonly<{
  module: Readonly<Record<string, unknown>>;
  cache: unknown;
  asked: () => readonly Asked[];
  fetched: () => readonly Asked[];
  told: () => Told;
  refetched: () => readonly unknown[];
}> => {
  const asked: Asked[] = [];
  const fetched: Asked[] = [];
  const told: Told[number][] = [];
  const refetched: unknown[] = [];
  // What the last request settled with, which is what a cache then keeps.
  const settled: { reply: unknown } = { reply: undefined };
  // Whether every request has been called off, which leaves each question
  // at rest. And what the cache was last asked to find, for an emptying to
  // be written down with.
  const now: { calledOff: boolean; sought: Readonly<Record<string, unknown>> } = {
    calledOff: false,
    sought: {},
  };
  // The questions held that a removal has not taken out.
  const resting: Question[] = held(script.answering ?? "fetching").map(
    ({ name, readers, fetchStatus, data }) => ({
      name,
      getObserversCount: () => readers,
      get state() {
        return { fetchStatus: now.calledOff ? ("idle" as const) : fetchStatus, data };
      },
      reset: (): void => {
        told.push({
          did: "empty",
          key: now.sought["queryKey"],
          only: now.sought["fetchStatus"],
          what: name,
        });
      },
    }),
  );
  const under = (fetchStatus: unknown): readonly Question[] =>
    resting.filter(({ state }) => fetchStatus === undefined || state.fetchStatus === fetchStatus);
  // Held until the next turn of the loop, as a cache that has requests to
  // call off is: a module that did not wait for it would be seen not to.
  const cache = {
    cancelQueries: async ({ queryKey }: Readonly<{ queryKey: unknown }>): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      now.calledOff = true;
      told.push({ did: "cancel", key: queryKey });
    },
    invalidateQueries: ({
      queryKey,
      exact,
      refetchType,
    }: Readonly<{ queryKey: unknown; exact?: boolean; refetchType?: string }>): Promise<void> => {
      told.push({
        did: "invalidate",
        key: queryKey,
        ...(exact === undefined ? {} : { exact }),
        ...(refetchType === undefined ? {} : { only: refetchType }),
      });

      // Never settled: a write that waited for every page to be answered
      // again would never be answered itself.
      return new Promise(() => undefined);
    },
    removeQueries: ({
      queryKey,
      fetchStatus,
      predicate = () => true,
    }: Readonly<{
      queryKey: unknown;
      fetchStatus?: unknown;
      predicate?: (query: Question) => boolean;
    }>): void => {
      const taken = under(fetchStatus).filter(predicate);

      resting.splice(0, resting.length, ...resting.filter((query) => !taken.includes(query)));
      told.push({
        did: "remove",
        key: queryKey,
        ...(fetchStatus === undefined ? {} : { only: fetchStatus }),
        what: taken.map(({ name }) => name),
      });
    },
    getQueryCache: () => ({
      // The question under one key: the one a read through the cache waits
      // on, where the key is one such a read was asked under.
      find: ({ queryKey, exact }: Readonly<{ queryKey: unknown; exact?: boolean }>) =>
        exact === true &&
        fetched.some((asked) => JSON.stringify(asked.queryKey) === JSON.stringify(queryKey))
          ? resting.find(({ name }) => name === ANSWERING)
          : undefined,
      findAll: (sought: Readonly<Record<string, unknown>>) => {
        now.sought = sought;

        return under(sought["fetchStatus"]);
      },
    }),
    fetchQuery: (options: Asked): Promise<unknown> => {
      fetched.push(options);
      told.push({ did: "fetch", key: options.queryKey });

      const ask = options.queryFn as () => Promise<unknown>;

      return (script.fetching === undefined ? ask() : script.fetching(ask, fetched.length)).then(
        (reply) => {
          settled.reply = reply;

          return reply;
        },
      );
    },
    getQueryState: ():
      Readonly<{ dataUpdateCount: number; data: unknown; fetchStatus: Status }> | undefined => {
      const count =
        script.counting === undefined ? fetched.length : script.counting(fetched.length);

      return count === undefined
        ? undefined
        : {
            dataUpdateCount: count,
            data: script.holding === undefined ? settled.reply : script.holding(settled.reply),
            fetchStatus: fetched.length > 0 && script.requesting !== false ? "fetching" : "idle",
          };
    },
  };

  return {
    module: {
      skipToken: SKIP,
      useQuery: (options: Asked) => {
        asked.push(options);

        return {
          data: answered.data,
          isFetching: answered.isFetching ?? false,
          refetch: (how: unknown) => {
            refetched.push(how);

            return Promise.resolve();
          },
        };
      },
      useQueryClient: () => cache,
      isCancelledError: (cause: unknown): boolean =>
        typeof cause === "object" && cause !== null && "calledOff" in cause,
    },
    cache,
    asked: () => asked,
    fetched: () => fetched,
    told: () => told,
    refetched: () => refetched,
  };
};

/** What the library is handed in place of a question, where there is none to ask. */
const SKIP = Symbol("skipToken");

/** React, as far as these modules use it outside a render: a memo that is made when asked for. */
const react = { useMemo: <Made>(make: () => Made): Made => make() };

type Reply = Readonly<{ kind: string }>;
type Client = Readonly<Record<string, (...sent: readonly unknown[]) => Promise<Reply>>>;

/** A client whose every method answers with this kind, and writes down that it was called. */
const clientAnswering = (
  kind: string,
): Readonly<{ client: Client; called: () => readonly string[] }> => {
  const called: string[] = [];
  const method = (name: string) => (): Promise<Reply> => {
    called.push(name);

    return Promise.resolve({ kind });
  };

  return {
    client: Object.fromEntries(
      ["list", "read", "create", "createFromCsv", "update", "revise", "remove"].map((name) => [
        name,
        method(name),
      ]),
    ),
    called: () => called,
  };
};

type Held = Readonly<{ reply: unknown; asking: boolean; again: () => void }>;

type Hooks = Readonly<{
  useVisitList: (client: Client, question: unknown) => Held;
  useVisitRecord: (client: Client, id: unknown) => Held;
  useVisitWrites: (client: Client) => Client;
  useVisitReads: (client: Client) => Client;
  visitReads: (cache: unknown, client: Client) => Client;
  visitKeys: Readonly<{
    list: (question: unknown) => readonly unknown[];
    record: (id: unknown) => readonly unknown[];
  }>;
}>;

const hooksOf = (
  using: ReturnType<typeof library>,
  client: QueriesInput["client"] = everything,
): Hooks =>
  run(written(client), "queries.ts", {
    react,
    "@tanstack/react-query": using.module,
  }) as Hooks;

describe("a resource's module of queries", () => {
  it("parses, for a client that does everything and for one that only lists", () => {
    expect(syntaxErrors(written(everything), "queries.ts")).toEqual([]);
    expect(syntaxErrors(written(listed), "queries.ts")).toEqual([]);
  });

  it("is one module beside the pages, and says what its hooks are called", () => {
    const queries = emitQueries(input());

    expect(queries.file.path).toBe("queries.ts");
    expect(queries.binding).toEqual({
      module: "queries",
      list: "useVisitList",
      record: "useVisitRecord",
      writes: "useVisitWrites",
      reads: "useVisitReads",
      through: "visitReads",
    });
  });

  it("has no hook for what its client cannot do, and imports nothing it then has no use for", () => {
    const queries = emitQueries(input(listed));

    expect(queries.binding).toEqual({
      module: "queries",
      list: "useVisitList",
      reads: "useVisitReads",
      through: "visitReads",
    });
    expect(queries.file.content).not.toContain("useVisitRecord");
    expect(queries.file.content).not.toContain("useVisitWrites");
    // An import nothing uses, which a strict project refuses.
    expect(queries.file.content).not.toMatch(/import [^;]*\bskipToken\b/);
    // And nothing is said of a caller no route of this client can refuse.
    expect(queries.file.content).not.toContain("removeQueries");
    expect(importedBy(queries.file.content)).toEqual([
      "react",
      "@tanstack/react-query",
      "./client",
    ]);
  });

  it("imports React, the library and its own client, and nothing else", () => {
    expect(importedBy(written())).toEqual(["react", "@tanstack/react-query", "./client"]);
  });

  it("keeps a page of the list under everything it was asked for, and a record under its key as text", () => {
    const { visitKeys } = hooksOf(library());
    const question = { limit: 20, offset: 40, filter: { status: "open" } };

    expect(visitKeys.list(question)).toEqual(["formation", "visits", "list", question]);
    expect(visitKeys.record(7)).toEqual(["formation", "visits", "record", "7"]);
    // A key that is a number and one that is its text are one record.
    expect(visitKeys.record("7")).toEqual(visitKeys.record(7));
  });

  it("asks for a page of the list with the client it was handed, under that page's own key", async () => {
    const using = library({ data: { kind: "ok" }, isFetching: true });
    const { client, called } = clientAnswering("ok");
    const question = { limit: 20, offset: 0 };
    const held = hooksOf(using).useVisitList(client, question);
    const [asked] = using.asked();

    expect(asked?.queryKey).toEqual(["formation", "visits", "list", question]);
    expect(await (asked?.queryFn as () => Promise<Reply>)()).toEqual({ kind: "ok" });
    expect(called()).toEqual(["list"]);
    expect(held.reply).toEqual({ kind: "ok" });
    expect(held.asking).toBe(true);
  });

  it("asks only when a page asks: no answer is taken for current, and nothing is asked again unasked", () => {
    const using = library();
    const hooks = hooksOf(using);

    hooks.useVisitList(clientAnswering("ok").client, { limit: 20, offset: 0 });
    hooks.useVisitRecord(clientAnswering("found").client, "a");

    using.asked().forEach((asked) =>
      expect(asked).toMatchObject({
        // Asked whenever a hook comes to a question, whatever the computer's
        // clock says of how old the answer held is: one word for a hook
        // drawn anew, and a time no clock satisfies for a hook that moves
        // to another question while it is drawn.
        staleTime: Number.NEGATIVE_INFINITY,
        refetchOnMount: "always",
        gcTime: 300_000,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        networkMode: "always",
        structuralSharing: false,
      }),
    );
  });

  it("joins a request that is under way when it is asked again, and starts no second one", () => {
    const using = library();

    hooksOf(using).useVisitList(clientAnswering("ok").client, { limit: 20, offset: 0 }).again();

    expect(using.refetched()).toEqual([{ cancelRefetch: false }]);
  });

  it("asks for one record by its key, and for nothing where there is no key", async () => {
    const using = library({ data: { kind: "found" } });
    const hooks = hooksOf(using);
    const { client, called } = clientAnswering("found");
    const one = hooks.useVisitRecord(client, 7);
    const none = hooks.useVisitRecord(client, undefined);
    const [asked, unasked] = using.asked();

    expect(asked?.queryKey).toEqual(["formation", "visits", "record", "7"]);
    expect(await (asked?.queryFn as () => Promise<Reply>)()).toEqual({ kind: "found" });
    expect(called()).toEqual(["read"]);
    expect(one.reply).toEqual({ kind: "found" });

    // No question, under a key no record is kept under, and nothing held:
    // not whatever the library last held there.
    expect(unasked?.queryFn).toBe(SKIP);
    expect(unasked?.queryKey).not.toEqual(asked?.queryKey);
    expect(unasked?.queryKey).not.toContain("record");
    expect(none.reply).toBeUndefined();

    none.again();
    expect(using.refetched()).toEqual([]);

    one.again();
    expect(using.refetched()).toEqual([{ cancelRefetch: false }]);
  });

  it("tells the cache of every method that writes, and of none that reads", async () => {
    const using = library();
    const { client, called } = clientAnswering("done");
    const writes = hooksOf(using).useVisitWrites(client);

    // The two that read are the client's own, untouched.
    expect(writes["list"]).toBe(client["list"]);
    expect(writes["read"]).toBe(client["read"]);
    await writes["list"]?.();
    await writes["read"]?.();
    expect(using.told()).toEqual([]);

    const writing = ["create", "createFromCsv", "update", "revise", "remove"];

    await writing.reduce(
      (before, name) => before.then(() => writes[name]?.()).then(() => undefined),
      Promise.resolve(),
    );

    expect(called()).toEqual(["list", "read", ...writing]);
    expect(using.told().filter(({ did }) => did !== "remove")).toEqual(
      writing.flatMap(() => [
        { did: "cancel", key: ["formation"] },
        { did: "invalidate", key: ["formation"] },
      ]),
    );
  });

  // Called off, a question is put back with the answer the write made stale.
  // One a hook is reading is asked again by the same write. One nothing is
  // reading would keep it, for the next page that opens on it to draw.
  it("takes out, once a write has called everything off, each question that was being asked for no hook, and no other", async () => {
    const using = library();

    await hooksOf(using).useVisitWrites(clientAnswering("created").client)["create"]?.();

    expect(using.told()).toEqual([
      { did: "cancel", key: ["formation"] },
      {
        did: "remove",
        key: ["formation"],
        // At rest by then, as everything is. Not the one that was at rest
        // before: what it holds is asked for again when a page shows it.
        only: "idle",
        what: ["read by nothing, and being asked", ANSWERING],
      },
      { did: "invalidate", key: ["formation"] },
    ]);
  });

  it("hands back what the write was answered with, once what was on its way is called off", async () => {
    const using = library();
    const writes = hooksOf(using).useVisitWrites(clientAnswering("created").client);

    // It settles, though the stand-in's `invalidateQueries` never does: a
    // write is not kept waiting for every page to be answered again.
    expect(await writes["create"]?.({ title: "x" })).toEqual({ kind: "created" });
    // Called off before anything is asked again: a request that left before
    // the write could otherwise answer with things as they were.
    expect(using.told().map(({ did }) => did)).toEqual(["cancel", "remove", "invalidate"]);
  });

  it("asks nothing again after a write that stored nothing, and does after any other answer", async () => {
    const toldAfter = async (kind: string): Promise<number> => {
      const using = library();

      await hooksOf(using).useVisitWrites(clientAnswering(kind).client)["create"]?.();

      // What a refusal of the caller drops is another matter, held below.
      return using.told().filter(({ did }) => did === "cancel" || did === "invalidate").length;
    };

    // Refused before anything was stored: the cache is as true as it was.
    expect(
      await Promise.all(
        ["unauthenticated", "forbidden", "invalid", "too_large", "malformed"].map(toldAfter),
      ),
    ).toEqual([0, 0, 0, 0, 0]);
    // Stored, or possibly stored, or a kind nothing here has heard of.
    expect(
      await Promise.all(
        ["created", "not_found", "conflict", "changed", "unreachable", "unexpected", "teapot"].map(
          toldAfter,
        ),
      ),
    ).toEqual([2, 2, 2, 2, 2, 2, 2]);
  });

  it("lists, of the replies that stored nothing, only the ones this client's writes can give", () => {
    const open: QueriesInput["client"] = {
      ...everything,
      list: call("list", "ok", ["invalid"]),
      read: call("read", "found", ["not_found"]),
      writes: [call("create", "created", ["invalid"])],
    };

    expect(written(open)).toContain('const UNSTORED: readonly string[] = ["invalid"];');
    // Nothing here says an open route can refuse a caller.
    expect(written(open)).not.toMatch(/"unauthenticated"|"forbidden"/);
  });

  it("drops every answer it holds when a read or a write is told the caller is not known", async () => {
    const dropped = async (
      act: (hooks: Hooks, using: ReturnType<typeof library>, client: Client) => unknown,
      kind = "unauthenticated",
    ): Promise<Told> => {
      const using = library();

      await act(hooksOf(using), using, clientAnswering(kind).client);

      return using.told().filter(({ did }) => did === "remove" || did === "empty");
    };
    // Under every key formation keeps. One that no hook is reading is taken
    // out, whether it is being asked or not: left being asked, a write that
    // called its request off would have the library put back what it held.
    // One a hook is reading is emptied where it is, so that the hook stays
    // on it: taken out, the hook would put the question back and ask it, and
    // no write would reach it. Two a hook is reading are left: one that
    // holds this refusal already, which its page may not have drawn yet, and
    // one that is being asked, whose own reply takes the place of what it
    // holds.
    const emptying = { did: "empty", key: ["formation"], only: "idle", what: "read by a hook" };
    const all = [
      {
        did: "remove",
        key: ["formation"],
        what: ["read by nothing", "read by nothing, and being asked", ANSWERING],
      },
      emptying,
    ];
    // For a read asked through the cache, the question it waits on is left
    // while it is being asked: this reply is its answer, on its way back.
    const allButItsOwn = [
      {
        did: "remove",
        key: ["formation"],
        what: ["read by nothing", "read by nothing, and being asked"],
      },
      emptying,
    ];
    const queryFn = (using: ReturnType<typeof library>): Promise<unknown> =>
      (using.asked()[0]?.queryFn as () => Promise<unknown>)();

    expect(
      await dropped((hooks, using, client) => {
        hooks.useVisitList(client, { limit: 20, offset: 0 });

        return queryFn(using);
      }),
    ).toEqual(all);
    expect(
      await dropped((hooks, using, client) => {
        hooks.useVisitRecord(client, 7);

        return queryFn(using);
      }),
    ).toEqual(all);
    expect(
      await dropped((hooks, using, client) => hooks.visitReads(using.cache, client)["read"]?.(7)),
    ).toEqual(allButItsOwn);
    expect(
      await dropped((hooks, using, client) => hooks.visitReads(using.cache, client)["list"]?.()),
    ).toEqual(allButItsOwn);
    expect(await dropped((hooks, _, client) => hooks.useVisitWrites(client)["create"]?.())).toEqual(
      all,
    );
    // Its own question too, where that is no longer being asked: a write
    // called its request off, the library put back what was held before it,
    // and the reply that then came is nobody's.
    const calledOffSince = library({}, { answering: "idle" });

    await hooksOf(calledOffSince)
      .visitReads(calledOffSince.cache, clientAnswering("unauthenticated").client)
      ["read"]?.(7);
    expect(calledOffSince.told().filter(({ did }) => did === "remove" || did === "empty")).toEqual(
      all,
    );
    // And nothing for any other answer, a refusal of something else among them.
    expect(
      await dropped((hooks, _, client) => hooks.useVisitWrites(client)["create"]?.(), "forbidden"),
    ).toEqual([]);
    expect(
      await dropped(
        (hooks, using, client) => hooks.visitReads(using.cache, client)["read"]?.(7),
        "found",
      ),
    ).toEqual([]);
  });
});

/** Whether a promise settles, either way, in the time a test can wait. */
const settles = (promise: Promise<unknown> | undefined): Promise<boolean> =>
  Promise.race([
    (promise ?? Promise.resolve()).then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 30)),
  ]);

// The library's cache is a `QueryClient`, and a resource's client is a
// `<Name>Client`: a resource called Query has a client of the library's name.
// The module imported both under it, and meant either by it.
describe("the module of queries of a resource whose client has a name the library has", () => {
  const named = (name: string): QueriesInput => ({
    name,
    noun: name.toLowerCase(),
    slug: `${name.toLowerCase()}s`,
    client: { ...everything, type: `${name}Client` },
  });
  const query = emitQueries(named("Query")).file.content;

  it("says no name twice", () => {
    // The check is one that can find something: a module that does import a
    // name twice is told so.
    expect(
      saidTwice('import type { A } from "a";\nimport type { A } from "b";\n', "twice.ts"),
    ).toEqual(["A"]);
    expect(syntaxErrors(query, "queries.ts")).toEqual([]);
    expect(saidTwice(query, "queries.ts")).toEqual([]);
  });

  it("imports the library's cache under another name, and means the client by its own", () => {
    expect(query).toContain(
      'import type { QueryClient as AppCache } from "@tanstack/react-query";',
    );
    expect(query).toContain('import type { QueryClient } from "./client";');
    // The resource's client, by the name its own module exports.
    expect(query).toContain(
      'export type QueryListQuestion = NonNullable<Parameters<QueryClient["list"]>[0]>;',
    );
    // And the cache, wherever one is handed in: never the client's type.
    expect(query).toContain(
      "export const queryReads = (cache: AppCache, client: QueryClient): QueryClient => ({",
    );
    expect(query).toContain("const told = async (cache: AppCache): Promise<void> => {");
    expect(query).not.toMatch(/cache: QueryClient\b/);
  });

  it("is the module it always was for every other resource: the library's own name, and no other", () => {
    const visit = written();

    expect(visit).toContain('import type { QueryClient } from "@tanstack/react-query";');
    expect(visit).toContain(
      "export const visitReads = (cache: QueryClient, client: VisitClient): VisitClient => ({",
    );
    expect(visit).not.toContain("AppCache");
    expect(saidTwice(visit, "queries.ts")).toEqual([]);
  });

  it.each(["Queries", "QueryClient", "Cache", "AppCache", "UseQuery", "Mutation"])(
    "says no name twice for a resource called %s",
    (name) => {
      const module = emitQueries(named(name)).file.content;

      expect(syntaxErrors(module, "queries.ts")).toEqual([]);
      expect(saidTwice(module, "queries.ts")).toEqual([]);
    },
  );
});

describe("a client whose reads are asked through the cache", () => {
  it("asks the cache for each read under the key a page holds it by, and hands the rest of the client back as it was", async () => {
    const using = library();
    const { client, called } = clientAnswering("found");
    const hooks = hooksOf(using);
    const reads = hooks.visitReads(using.cache, client);
    const question = { limit: 20, offset: 0 };

    expect(await reads["read"]?.(7)).toEqual({ kind: "found" });
    expect(await reads["list"]?.(question)).toEqual({ kind: "found" });
    // Asked with no question, a list is the one a page asks with none.
    await reads["list"]?.();

    expect(using.fetched().map(({ queryKey }) => queryKey)).toEqual([
      hooks.visitKeys.record(7),
      hooks.visitKeys.list(question),
      hooks.visitKeys.list({}),
    ]);
    expect(called()).toEqual(["read", "list", "list"]);
    // Asked as a page asks: the routes every time, and nothing held is taken
    // for the answer.
    using
      .fetched()
      .forEach((asked) =>
        expect(asked).toMatchObject({ staleTime: Number.NEGATIVE_INFINITY, retry: false }),
      );
    // What is held under the key is marked as no longer current before the
    // cache is asked, and nothing is asked again by the marking: that is
    // what has the library make a request whatever the clock says. That
    // key, and none under it.
    expect(using.told().slice(0, 2)).toEqual([
      { did: "invalidate", key: hooks.visitKeys.record(7), exact: true, only: "none" },
      { did: "fetch", key: hooks.visitKeys.record(7) },
    ]);
    expect(using.told().filter(({ did }) => did === "invalidate")).toHaveLength(3);
    // Nothing that writes is touched: writes are told by another wrapper.
    ["create", "createFromCsv", "update", "revise", "remove"].forEach((name) =>
      expect(reads[name]).toBe(client[name]),
    );
    // Nor a file of the list and a list that is followed, which are no
    // answers a page keeps: a followed list is followed as it was, through
    // this client and through the one that tells of writes.
    const followed = { ...client, listCsv: client["list"], follow: client["read"] } as Client;

    [hooks.visitReads(using.cache, followed), hooks.useVisitWrites(followed)].forEach((wrapped) => {
      expect(wrapped["follow"]).toBe(followed["follow"]);
      expect(wrapped["listCsv"]).toBe(followed["listCsv"]);
    });
    // And the hook is the same thing, for the cache a component is drawn under.
    expect(await hooks.useVisitReads(client)["read"]?.(7)).toEqual({ kind: "found" });
    expect(using.fetched()).toHaveLength(4);
  });

  it("asks again where the library hands back what was held before a write called the request off", async () => {
    const stale = { kind: "found", version: 1 };
    const using = library(
      {},
      {
        // The first request is called off and settles with what was held;
        // the second is answered by the routes.
        fetching: (ask, nth) => (nth === 1 ? Promise.resolve(stale) : ask()),
        // One answer under the key until the second request is answered.
        counting: (nth) => (nth < 2 ? 1 : 2),
      },
    );
    const { client, called } = clientAnswering("found");

    expect(await hooksOf(using).visitReads(using.cache, client)["read"]?.(7)).toEqual({
      kind: "found",
    });
    expect(using.fetched()).toHaveLength(2);
    expect(called()).toEqual(["read"]);
  });

  it("asks again where a request that held nothing was called off", async () => {
    const using = library(
      {},
      { fetching: (ask, nth) => (nth === 1 ? Promise.reject(calledOff(false)) : ask()) },
    );

    expect(
      await hooksOf(using).visitReads(using.cache, clientAnswering("found").client)["read"]?.(7),
    ).toEqual({ kind: "found" });
    expect(using.fetched()).toHaveLength(2);
  });

  // What was held is handed back, the count has not moved, and the routes
  // were not being asked: the cache made no request. Asking again would get
  // the same in the same turn, without end. The stand-in stops a read that
  // goes on asking, so that this fails and does not hang.
  const unasking = (settling: (nth: number) => Promise<unknown>): ReturnType<typeof library> =>
    library(
      {},
      {
        fetching: (_, nth) =>
          nth > 20 ? Promise.reject(new Error("Asked without end.")) : settling(nth),
        counting: () => 1,
        requesting: false,
      },
    );

  it("settles that none came, and does not ask again, where the cache asked the routes nothing", async () => {
    const none = {
      kind: "unreachable",
      cause: expect.stringContaining("asked the routes nothing"),
    };

    await Promise.all(
      [
        unasking(() => Promise.resolve({ kind: "found", version: 1 })),
        unasking(() => Promise.reject(calledOff(false))),
      ].map(async (using) => {
        const { client, called } = clientAnswering("found");

        expect(await hooksOf(using).visitReads(using.cache, client)["read"]?.(7)).toEqual(none);
        expect(using.fetched()).toHaveLength(1);
        expect(called()).toEqual([]);
      }),
    );
  });

  // The three ways an answer is nobody's to be given by the time it is
  // looked at. Emptied while the request was out: the library calls it off
  // quietly. Emptied as it was answered: nothing is under the key any more.
  // Told to drop what it held as it was answered: the key is there, and what
  // it keeps is not the answer.
  const emptied = (): readonly ReturnType<typeof library>[] => [
    library({}, { fetching: () => Promise.reject(calledOff(true)) }),
    library({}, { counting: (nth) => (nth === 0 ? 0 : undefined) }),
    library({}, { holding: () => undefined }),
  ];

  it("is answered that none came, with nothing the routes said, and asks nothing more, once the cache was emptied under it", async () => {
    const read = (using: ReturnType<typeof library>): Promise<Reply> | undefined =>
      hooksOf(using).visitReads(using.cache, clientAnswering("found").client)["read"]?.(7);
    const list = (using: ReturnType<typeof library>): Promise<Reply> | undefined =>
      hooksOf(using).visitReads(using.cache, clientAnswering("ok").client)["list"]?.();
    // The client's own reply for a request that came to nothing, and why: so
    // code that awaits a read finishes, and is handed no answer of the routes.
    const none = { kind: "unreachable", cause: expect.stringContaining("emptied") };

    await Promise.all(
      [read, list].flatMap((asked) =>
        emptied().map(async (using) => {
          expect(await asked(using)).toEqual(none);
          expect(using.fetched()).toHaveLength(1);
        }),
      ),
    );
    // And nothing is written that leaves a read unanswered.
    expect(written()).not.toContain("unanswered");
  });

  it("leaves a read unanswered once the cache was emptied under it, where the client has no reply for a request that came to nothing", async () => {
    // A client no adapter of formation's writes: its reads cannot say that
    // a request went nowhere, and nothing else in their union is safe to say.
    const silent: QueriesInput["client"] = {
      ...everything,
      list: { name: "list", done: "ok", others: ["unauthenticated", "invalid"] },
      read: { name: "read", done: "found", others: ["unauthenticated", "not_found"] },
    };

    expect(written(silent)).not.toMatch(/CALLED_OFF|calledOff/);
    expect(syntaxErrors(written(silent), "queries.ts")).toEqual([]);

    await Promise.all(
      emptied().map(async (using) => {
        const reads = hooksOf(using, silent).visitReads(using.cache, clientAnswering("ok").client);

        expect(await settles(reads["read"]?.(7))).toBe(false);
        expect(using.fetched()).toHaveLength(1);
      }),
    );

    // One that can say so of a record and not of the list is answered for
    // the one and left waiting for the other.
    const mixed: QueriesInput["client"] = { ...silent, read: everything.read };
    const [quietly] = emptied();
    const reads =
      quietly === undefined
        ? undefined
        : hooksOf(quietly, mixed).visitReads(quietly.cache, clientAnswering("ok").client);

    expect(await settles(reads?.["read"]?.(7))).toBe(true);
    expect(await settles(reads?.["list"]?.())).toBe(false);
  });

  it("hands on what went wrong that was no calling off", async () => {
    const using = library({}, { fetching: () => Promise.reject(new Error("no")) });

    await expect(
      hooksOf(using).visitReads(using.cache, clientAnswering("found").client)["read"]?.(7),
    ).rejects.toThrow("no");
    expect(using.fetched()).toHaveLength(1);
  });
});

// ---- The app's module ----------------------------------------------------------

type Element = Readonly<{
  type: unknown;
  key: unknown;
  props: Readonly<{ client: Cache; children: unknown }>;
}>;

type Cache = Readonly<{ made: number; cleared: () => number }>;

type Viewer =
  | Readonly<{ kind: "signed-in"; subject: string; roles: readonly string[] }>
  | Readonly<{ kind: "anonymous" }>;

type Provider = (
  props: Readonly<{ api: Readonly<{ url: string; fetch: unknown }>; viewer: Viewer }>,
) => Element;

/**
 * The provider's module, run, with as many places to draw it as are asked
 * for. A place is a component that is mounted: it has state of its own, kept
 * from one render of it to the next, as React keeps it.
 */
const provided = (): Readonly<{
  place: () => Provider;
  made: () => number;
  /**
   * What React does once a place is on the page: runs the effect its last
   * draw left. Hands back what takes the place off the page again.
   */
  shown: () => () => void;
  /** The cache for whoever is looking, as the module of pages asks for it. */
  cacheFor: (api: Parameters<Provider>[0]["api"], viewer: Viewer) => Cache;
}> => {
  const caches: Cache[] = [];
  const PROVIDER = Symbol("QueryClientProvider");
  // The state of whichever place is being drawn: read as the provider calls
  // `useState`, and set by `place` just before it does.
  const drawing: { cell: { value: unknown } | undefined } = { cell: undefined };
  // The effect of the place drawn last, to be run when a test says it is shown.
  const left: { effect: (() => () => void) | undefined } = { effect: undefined };
  const exported = run(emitDataProvider({ pages: "./pages" }), "data.tsx", {
    react: {
      useEffect: (effect: () => () => void) => {
        left.effect = effect;
      },
      useState: (initial: unknown) => {
        const cell = drawing.cell;

        if (cell === undefined) throw new Error("Drawn outside a place.");
        if (cell.value === undefined) cell.value = { held: initial };

        const state = cell.value as { held: unknown };

        return [
          state.held,
          (next: unknown) => {
            state.held = next;
          },
        ];
      },
    },
    "react/jsx-runtime": {
      jsx: (type: unknown, props: Element["props"], key: unknown): Element => ({
        type,
        key,
        props,
      }),
    },
    "@tanstack/react-query": {
      QueryClientProvider: PROVIDER,
      // Made with `new`, as the library's is. A function that hands back an
      // object is one `new` can be used on, and is no class.
      QueryClient: function QueryClient(): Cache {
        const cleared = { times: 0 };
        const cache = {
          made: caches.length,
          cleared: () => cleared.times,
          clear: () => {
            cleared.times += 1;
          },
        };

        caches.push(cache);

        return cache;
      },
    },
  });
  const DataProvider = exported["DataProvider"] as Provider;

  return {
    place: () => {
      const cell = { value: undefined };

      return (props) => {
        drawing.cell = cell;

        return DataProvider(props);
      };
    },
    made: () => caches.length,
    shown: () => {
      if (left.effect === undefined) throw new Error("Nothing was drawn.");

      return left.effect();
    },
    cacheFor: exported["cacheFor"] as ReturnType<typeof provided>["cacheFor"],
  };
};

/** Everything queued so far, run. */
const queued = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const ada: Viewer = { kind: "signed-in", subject: "ada", roles: ["buyer"] };
const grace: Viewer = { kind: "signed-in", subject: "grace", roles: ["buyer"] };

describe("the module that holds an app's cache", () => {
  it("parses, and imports React, the library and the types of the pages beside it", () => {
    const source = emitDataProvider({ pages: "./pages" });

    expect(syntaxErrors(source, "data.tsx")).toEqual([]);
    expect(importedBy(source)).toEqual(["react", "@tanstack/react-query", "./pages"]);
    // Types only from the pages: the pages import this module, and two
    // modules that each ran the other would be a circle.
    expect(source).toContain('import type { Api, Viewer } from "./pages";');
  });

  it("names the module of pages as the project names it", () => {
    expect(emitDataProvider({ pages: "./screens" })).toContain(
      'import type { Api, Viewer } from "./screens";',
    );
  });

  it("gives two pages drawn apart one cache, where they send with one fetch for one viewer", () => {
    const { place, made } = provided();
    const api = { url: "/api", fetch: () => undefined };
    const first = place()({ api, viewer: ada });
    // Another object that says the same: a viewer is made again on a render.
    const second = place()({ api: { ...api }, viewer: { ...ada, roles: [...ada.roles] } });

    expect(second.props.client).toBe(first.props.client);
    expect(made()).toBe(1);
  });

  it("draws the next viewer from an empty cache, and empties the last one's, though the fetch is the same", () => {
    const { place, made } = provided();
    const api = { url: "/api", fetch: () => undefined };
    const draw = place();
    const before = draw({ api, viewer: ada });
    const after = draw({ api, viewer: grace });

    expect(after.props.client).not.toBe(before.props.client);
    expect(made()).toBe(2);
    // What the last caller was answered is dropped, and not only let go of:
    // a page still drawn from it has nothing left to show.
    expect(before.props.client.cleared()).toBe(1);
    expect(after.props.client.cleared()).toBe(0);
  });

  it("keeps a cache for each of who is looking, what roles they hold, where the API is and what sends", () => {
    const send = (): undefined => undefined;
    const api = { url: "/api", fetch: send };
    const differing: readonly Parameters<Provider>[0][] = [
      { api, viewer: { ...ada, roles: ["buyer", "admin"] } },
      { api, viewer: { kind: "anonymous" } },
      { api: { url: "/other", fetch: send }, viewer: ada },
      { api: { url: "/api", fetch: () => undefined }, viewer: ada },
    ];

    differing.forEach((other) => {
      const { place } = provided();
      const draw = place();

      expect(draw(other).props.client).not.toBe(draw({ api, viewer: ada }).props.client);
    });
  });

  it("starts the pages under it again when the cache is another one, and not when it is the same", () => {
    const { place } = provided();
    const api = { url: "/api", fetch: () => undefined };
    const draw = place();
    const first = draw({ api, viewer: ada });
    const same = draw({ api, viewer: { ...ada } });
    const next = draw({ api, viewer: grace });
    const settled = draw({ api, viewer: grace });

    // The key is what tells React to throw the pages away and draw new ones:
    // a hook of the library keeps the cache it first saw.
    expect(same.key).toBe(first.key);
    expect(next.key).not.toBe(first.key);
    expect(settled.key).toBe(next.key);
  });

  it("hands the module of pages the cache the provider draws with", () => {
    const { place, cacheFor } = provided();
    const api = { url: "/api", fetch: () => undefined };

    expect(cacheFor(api, ada)).toBe(place()({ api, viewer: ada }).props.client);
  });

  it("empties a cache once nothing is drawn with it: what signing out, or a sign-in that ran out, comes to", async () => {
    const { place, shown } = provided();
    const api = { url: "/api", fetch: () => undefined };
    const cache = place()({ api, viewer: ada }).props.client;
    const gone = shown();

    await queued();
    expect(cache.cleared()).toBe(0);

    gone();
    await queued();
    expect(cache.cleared()).toBe(1);
  });

  it("keeps it from one page to the next, and while another page is still drawn with it", async () => {
    const { place, shown } = provided();
    const api = { url: "/api", fetch: () => undefined };
    const cache = place()({ api, viewer: ada }).props.client;
    const listGone = shown();

    // One page goes and the next comes in the same turn, as a router does it.
    listGone();
    place()({ api, viewer: ada });

    const recordGone = shown();

    await queued();
    expect(cache.cleared()).toBe(0);

    // Two on the page, and one of them goes.
    place()({ api, viewer: ada });
    shown()();
    await queued();
    expect(cache.cleared()).toBe(0);

    // And then the other.
    recordGone();
    await queued();
    expect(cache.cleared()).toBe(1);
  });
});
