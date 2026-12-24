import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { ListPageCall } from "./list-page.js";
import type { QueriesInput } from "./tanstack-query.js";
import { emitDataProvider, emitQueries } from "./tanstack-query.js";

/**
 * The two modules of a data layer written for TanStack Query, as text and as
 * what that text does when it is run.
 *
 * The library is not installed here, and is not what is tested: what it does
 * with a cache is its own to prove. What is pinned is what these modules ask
 * of it. Each is compiled and run against a stand-in that records what it was
 * asked, so that "every write tells the cache" is a write made and the cache
 * seen to be told, and not a sentence found in a file.
 */

const FAILURES = ["unreachable", "unexpected"];

const call = (name: string, done: string, others: readonly string[] = []): ListPageCall => ({
  name,
  done,
  others: [...others, ...FAILURES],
});

/** A client with every method one can have: two that read, five that write. */
const everything: QueriesInput["client"] = {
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
};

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
  ...new Set([...source.matchAll(/^import [^;]*? from "([^"]+)";$/gm)].map(([, from]) => from)),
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
type Told = readonly Readonly<{ did: "cancel" | "invalidate"; key: unknown }>[];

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
): Readonly<{
  module: Readonly<Record<string, unknown>>;
  asked: () => readonly Asked[];
  told: () => Told;
  refetched: () => readonly unknown[];
}> => {
  const asked: Asked[] = [];
  const told: Told[number][] = [];
  const refetched: unknown[] = [];
  // Held until the next turn of the loop, as a cache that has requests to
  // call off is: a module that did not wait for it would be seen not to.
  const cache = {
    cancelQueries: async ({ queryKey }: Readonly<{ queryKey: unknown }>): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      told.push({ did: "cancel", key: queryKey });
    },
    invalidateQueries: ({ queryKey }: Readonly<{ queryKey: unknown }>): Promise<void> => {
      told.push({ did: "invalidate", key: queryKey });

      // Never settled: a write that waited for every page to be answered
      // again would never be answered itself.
      return new Promise(() => undefined);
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
    },
    asked: () => asked,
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
    });
  });

  it("has no hook for what its client cannot do, and imports nothing it then has no use for", () => {
    const queries = emitQueries(input(listed));

    expect(queries.binding).toEqual({ module: "queries", list: "useVisitList" });
    expect(queries.file.content).not.toContain("useVisitRecord");
    expect(queries.file.content).not.toContain("useVisitWrites");
    // Each would be an import nothing uses, which a strict project refuses.
    ["useMemo", "useQueryClient", "QueryClient", "skipToken"].forEach((name) =>
      expect(queries.file.content).not.toMatch(new RegExp(`import [^;]*\\b${name}\\b`)),
    );
    expect(importedBy(queries.file.content)).toEqual(["@tanstack/react-query", "./client"]);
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
        staleTime: 0,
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
    expect(using.told()).toEqual(
      writing.flatMap(() => [
        { did: "cancel", key: ["formation"] },
        { did: "invalidate", key: ["formation"] },
      ]),
    );
  });

  it("hands back what the write was answered with, once what was on its way is called off", async () => {
    const using = library();
    const writes = hooksOf(using).useVisitWrites(clientAnswering("created").client);

    // It settles, though the stand-in's `invalidateQueries` never does: a
    // write is not kept waiting for every page to be answered again.
    expect(await writes["create"]?.({ title: "x" })).toEqual({ kind: "created" });
    // Called off before anything is asked again: a request that left before
    // the write could otherwise answer with things as they were.
    expect(using.told().map(({ did }) => did)).toEqual(["cancel", "invalidate"]);
  });

  it("asks nothing again after a write that stored nothing, and does after any other answer", async () => {
    const toldAfter = async (kind: string): Promise<number> => {
      const using = library();

      await hooksOf(using).useVisitWrites(clientAnswering(kind).client)["create"]?.();

      return using.told().length;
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
      writes: [call("create", "created", ["invalid"])],
    };

    expect(written(open)).toContain('const UNSTORED: readonly string[] = ["invalid"];');
    // Nothing here says an open route can refuse a caller.
    expect(written(open)).not.toMatch(/"unauthenticated"|"forbidden"/);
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
}> => {
  const caches: Cache[] = [];
  const PROVIDER = Symbol("QueryClientProvider");
  // The state of whichever place is being drawn: read as the provider calls
  // `useState`, and set by `place` just before it does.
  const drawing: { cell: { value: unknown } | undefined } = { cell: undefined };
  const exported = run(emitDataProvider({ pages: "./pages" }), "data.tsx", {
    react: {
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
  };
};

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
});
