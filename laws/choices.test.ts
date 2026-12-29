import type { StateLibraryId } from "@formationjs/registry";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { GeneratedResource, ResourceRequest } from "../packages/cli/src/resource.js";
import { emitDataProvider } from "../packages/framework-react/src/tanstack-query.js";
import { holds } from "./kit.js";
import { DRAWN, EVERYTHING, FORMED, SERVED, differing, filesOf, made } from "./made.js";
import type { JsonSchema } from "./schemas.js";
import { anySchema } from "./schemas.js";

/**
 * A choice changes what it is about, and nothing else.
 *
 * The generator is built so that the things somebody chooses never meet: a
 * state library and a UI kit each talk to a contract between them, an API
 * framework to a set of handlers that knows no framework. That is what lets
 * four state libraries and two kits be six adapters and not eight
 * combinations. It is also only true while nothing reaches round the
 * contract, and nothing but a test would notice the day something did.
 *
 * Each law here makes one choice two ways and looks at which files came out
 * different.
 */

const STATES: readonly StateLibraryId[] = ["formstand", "react-hook-form", "tanstack-form"];

/** The same schema asked for two ways; nothing to compare where it cannot be generated from. */
const bothWays = async (
  schema: JsonSchema,
  other: Partial<ResourceRequest>,
  // What the first way is, where it is not everything on the first stack.
  one: Partial<ResourceRequest> = EVERYTHING,
): Promise<readonly [GeneratedResource, GeneratedResource] | undefined> => {
  const [first, second] = await Promise.all([made(schema, one), made(schema, other)]);

  return first.kind === "ok" && second.kind === "ok" ? [first.value, second.value] : undefined;
};

/**
 * Everything, with the pages reading through one cache: what a project that
 * sets "data" under "web" is written with. These laws ask the generator
 * itself, which writes with what it is handed.
 */
const CACHED: Partial<ResourceRequest> = { ...EVERYTHING, data: { library: "tanstack-query" } };

/** The module a resource's pages read through, where the project keeps a cache. */
const QUERIES = "queries.ts";

/** The two hooks that say what a page does: the list's and one record's. */
const PAGE_HOOK = /^use\w+(List|Details)Page\.ts$/;

/**
 * The markup of the list's page and of its table. With a cache the table
 * takes one prop more and the page hands it: whether the rows are what the
 * cache held, for which every row's button is disabled.
 */
const LIST_MARKUP = /^\w+List(Page|Table)\.tsx$/;

/** Text without regard to where a line was broken: what is generated is not yet formatted. */
const spaceless = (text: string | undefined): string => (text ?? "").replace(/\s+/g, "");

/** A list's markup as it is written with a cache, without that one prop, and spaceless. */
const unheld = (markup: string): string =>
  spaceless(markup)
    // What the table takes, with what it says of it, and its default.
    .replace(/\/\*\*Setwhiletherowsarewhatacacheheld.*?\*\/held\?:boolean;/, "")
    .replace(/,held=false/, "")
    // What the page hands it.
    .replace(/held=\{page\.held\}/, "")
    // And each button it disables.
    .replace(/disabled=\{held\}/g, "");

/** A plain resource every law here can be asked of: one that is always generated from. */
const TASK = {
  title: "Task",
  type: "object",
  required: ["id", "title"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    title: { type: "string", minLength: 1 },
    done: { type: "boolean" },
  },
  // Held to the type and not given it, so that a law can add a property to
  // the ones it has: given it, what `properties` holds is not known.
} satisfies JsonSchema;

/** Every module a text imports, each once. */
const importedBy = (source: string): readonly string[] => [
  ...new Set(
    [...source.matchAll(/^import [^;]*? from "([^"]+)";$/gm)].flatMap(([, from]) =>
      from === undefined ? [] : [from],
    ),
  ),
];

const WRITING = ["POST", "PUT", "PATCH", "DELETE"];

/**
 * The methods of a generated client that write, read off the client's own
 * text and not off anything the generator said of it: a method writes when a
 * request it makes is not a GET. The request's method is a string in the
 * method's own body, or in the body of a function declared in the client
 * that it calls (a file of records is sent by one).
 */
const methodsOf = (client: string): readonly Readonly<{ name: string; writes: boolean }>[] => {
  const source = ts.createSourceFile("client.ts", client, ts.ScriptTarget.ES2022, true);
  const within = (node: ts.Node): readonly ts.Node[] => [
    node,
    ...node.getChildren(source).flatMap(within),
  ];
  const all = within(source);
  // Every function the module declares by name, with what it holds.
  const declared = new Map(
    all.flatMap((node) =>
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      ts.isArrowFunction(node.initializer)
        ? [[node.name.text, node.initializer] as const]
        : [],
    ),
  );
  const sends = (body: ts.Node, followed: boolean): boolean =>
    within(body).some(
      (node) =>
        (ts.isStringLiteral(node) && WRITING.includes(node.text)) ||
        (followed &&
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          // `followOn` makes a client of its own to follow with. Making one sends nothing.
          !/^create\w+Client$/.test(node.expression.text) &&
          sends(declared.get(node.expression.text) ?? source.endOfFileToken, false)),
    );
  // The client is the last object the module's factory hands back whose
  // members are functions.
  const clients = all.filter(
    (node): node is ts.ObjectLiteralExpression =>
      ts.isObjectLiteralExpression(node) &&
      ts.isReturnStatement(node.parent) &&
      node.properties.length > 0 &&
      node.properties.every(
        (member) => ts.isPropertyAssignment(member) && ts.isArrowFunction(member.initializer),
      ),
  );

  return (clients.at(-1)?.properties ?? []).flatMap((member) =>
    ts.isPropertyAssignment(member)
      ? [{ name: member.name.getText(source), writes: sends(member.initializer, true) }]
      : [],
  );
};

const writingMethods = (client: string): readonly string[] =>
  methodsOf(client)
    .filter(({ writes }) => writes)
    .map(({ name }) => name);

/** The others: every method of a generated client that asks and changes nothing. */
const readingMethods = (client: string): readonly string[] =>
  methodsOf(client)
    .filter(({ writes }) => !writes)
    .map(({ name }) => name);

/**
 * The reads that are no answer a page keeps, and so are not asked through a
 * cache: a file of the list for somebody to save, and a list that is followed,
 * which is a stream, on one connection or on as many as a program needs. Named
 * here, so that another method that reads has to be asked through the cache or
 * be added to this by somebody who meant it.
 */
const NOT_KEPT: readonly string[] = ["listCsv", "follow", "followOn"];

/** The methods a module of queries hands back asked through the cache. */
const askedMethods = (queries: string): readonly string[] =>
  [...queries.matchAll(/^\s+(\w+): \((?:question|id)\) =>\s+asked\(\s*cache,/gm)].flatMap(
    ([, method]) => (method === undefined ? [] : [method]),
  );

/**
 * What a page's hook reaches on the client it was handed: every `client.name`
 * in the file, called or not, so that a method taken off the client and
 * called later is seen too.
 *
 * But for what is inside `useRelated`. The client there is not the page's:
 * it is another resource's, handed in by the module of pages, and that module
 * is what hands one that reads through the cache (held where it is written:
 * `app-pages.test.ts`, and against the library in `examples/golden`).
 */
const reachedOnClient = (hook: string): readonly string[] => {
  const source = ts.createSourceFile("hook.ts", hook, ts.ScriptTarget.ES2022, true);
  const reached = (node: ts.Node): readonly string[] =>
    ts.isVariableDeclaration(node) && node.name.getText(source) === "useRelated"
      ? []
      : [
          ...(ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "client"
            ? [node.name.text]
            : []),
          ...node.getChildren(source).flatMap(reached),
        ];

  return reached(source);
};

/** What a browser keeps from one visit to the next, and what the library stores a cache with. */
const STORES =
  /\b(localStorage|sessionStorage|indexedDB|cookie|persistQueryClient|PersistQueryClientProvider|createSyncStoragePersister|createAsyncStoragePersister|dehydrate|hydrate)\b/;

/** The methods a module of queries hands back telling the cache. */
const toldMethods = (queries: string): readonly string[] =>
  [...queries.matchAll(/^\s+(\w+): telling\(cache, client\.(\w+)\),$/gm)].flatMap(
    ([, as, method]) => (as === method && method !== undefined ? [method] : ["mismatched"]),
  );

describe("a choice changes what it is about, and nothing else", () => {
  it("the UI kit changes what is drawn, and no file that is not markup", async () => {
    await holds(anySchema, async (schema) => {
      const pair = await bothWays(schema, {
        ...EVERYTHING,
        form: { stack: { stateLibrary: "zustand", uiLibrary: "shadcn" } },
        listPage: { stack: { uiLibrary: "shadcn" } },
      });

      // The routes, the client, the form's state and what the page does are
      // one text under either kit.
      expect(
        pair === undefined ? [] : differing(...pair).filter((path) => !path.endsWith(".tsx")),
      ).toEqual([]);
    });
  });

  it("the state library changes the form's own folder, and nothing outside it", async () => {
    await holds(anySchema, async (schema) => {
      const pairs = await Promise.all(
        STATES.map((stateLibrary) =>
          bothWays(schema, { ...EVERYTHING, form: { stack: { ...FORMED.stack, stateLibrary } } }),
        ),
      );

      // The page opens the form through three names every state library
      // gives it, so the page is one text whichever holds the values.
      expect(
        pairs.flatMap((pair) =>
          pair === undefined
            ? []
            : differing(...pair).filter(
                (path) => !path.startsWith(`${pair[0].form?.folder ?? ""}/`),
              ),
        ),
      ).toEqual([]);
    });
  });

  it("the API framework changes the routes, and nothing else", async () => {
    await holds(anySchema, async (schema) => {
      const pairs = await Promise.all(
        (["express", "fastify"] as const).map((api) =>
          bothWays(schema, { ...EVERYTHING, server: { ...SERVED, api } }),
        ),
      );

      // What a request is answered with is decided in handlers that know no
      // framework. That one file differs is the whole of a framework's part.
      expect(
        pairs
          .flatMap((pair) => (pair === undefined ? [] : [differing(...pair)]))
          .filter((changed) => changed.join() !== "routes.ts"),
      ).toEqual([]);
    });
  });

  it("what the pages keep answers in adds one module, and changes what the two pages do and nothing else", async () => {
    // That it is about anything: a plain resource is generated both ways,
    // and these are what came out different. The three that say what a page
    // does, and the list's markup, for the one prop that says its rows are
    // what the cache held.
    const plain = await bothWays(TASK, CACHED);

    expect(plain === undefined ? undefined : [...differing(...plain)].sort()).toEqual([
      "TaskListPage.tsx",
      "TaskListTable.tsx",
      QUERIES,
      "useTaskDetailsPage.ts",
      "useTaskListPage.ts",
    ]);
    // And the reading below finds that prop where it is.
    expect(unheld("<Button\n  onClick={go}\n  disabled={held}\n>")).toBe("<ButtononClick={go}>");

    await holds(anySchema, async (schema) => {
      const pair = await bothWays(schema, CACHED);

      if (pair === undefined) return;

      const [without, cached] = pair;

      // The routes, the client, the form, the markup of a record's page
      // and the folder's index are one text with a cache or without.
      expect(
        differing(without, cached).filter(
          (path) => path !== QUERIES && !PAGE_HOOK.test(path) && !LIST_MARKUP.test(path),
        ),
      ).toEqual([]);
      // And the list's markup is, but for that prop: with it taken out, and
      // both texts read without regard to where a line was broken, they are
      // one text.
      [...filesOf(cached)]
        .filter(([path]) => LIST_MARKUP.test(path))
        .forEach(([path, markup]) =>
          expect(unheld(markup)).toBe(spaceless(filesOf(without).get(path))),
        );
      expect(filesOf(without).has(QUERIES)).toBe(false);
      // Where there is a page, there is the module it reads through.
      expect(filesOf(cached).has(QUERIES)).toBe(cached.listPage !== undefined);
    });
  });

  it("with a cache, the UI kit still changes what is drawn, and no file that is not markup", async () => {
    await holds(anySchema, async (schema) => {
      const pair = await bothWays(
        schema,
        {
          ...CACHED,
          form: { stack: { stateLibrary: "zustand", uiLibrary: "shadcn" } },
          listPage: { stack: { uiLibrary: "shadcn" } },
        },
        CACHED,
      );

      // The module of queries among them: it is one text under either kit.
      expect(
        pair === undefined ? [] : differing(...pair).filter((path) => !path.endsWith(".tsx")),
      ).toEqual([]);
    });
  });

  it("with a cache, the state library still changes the form's own folder, and nothing outside it", async () => {
    await holds(anySchema, async (schema) => {
      const pairs = await Promise.all(
        STATES.map((stateLibrary) =>
          bothWays(
            schema,
            { ...CACHED, form: { stack: { ...FORMED.stack, stateLibrary } } },
            CACHED,
          ),
        ),
      );

      expect(
        pairs.flatMap((pair) =>
          pair === undefined
            ? []
            : differing(...pair).filter(
                (path) => !path.startsWith(`${pair[0].form?.folder ?? ""}/`),
              ),
        ),
      ).toEqual([]);
    });
  });

  it("with a cache, every method of the client that writes tells it, and no method that reads does", async () => {
    // What the reading of a client below finds in one that does everything,
    // so that the law is not held by a reading that finds nothing.
    const everything = await made(TASK, CACHED);
    const files = everything.kind === "ok" ? filesOf(everything.value) : undefined;

    expect(writingMethods(files?.get("client.ts") ?? "")).toEqual([
      "create",
      "createFromCsv",
      "update",
      "revise",
      "remove",
    ]);

    // With every operation, and with fewer: a resource that takes no writes
    // has nothing to tell, and one that only creates tells of that.
    const asked: readonly Partial<ResourceRequest>[] = [
      CACHED,
      { ...CACHED, operations: ["list", "read"] },
      { ...CACHED, operations: ["list", "create"] },
      { ...CACHED, operations: ["list", "read", "update", "delete"] },
    ];

    await holds(anySchema, async (schema) => {
      const written = await Promise.all(asked.map((request) => made(schema, request)));

      written.forEach((outcome) => {
        if (outcome.kind !== "ok") return;

        const queries = filesOf(outcome.value).get(QUERIES);
        const client = filesOf(outcome.value).get("client.ts");

        // No page, and so no module for it to read through.
        if (queries === undefined || client === undefined) return;

        expect(toldMethods(queries)).toEqual(writingMethods(client));
      });
    });
  });

  // The other half of what a cache is for. A read that went round it would
  // be answered and held nowhere, and what is worse, would be drawn after
  // whoever asked had stopped being who is looking: the cache is what drops
  // an answer for the last caller.
  it("with a cache, a page asks its client for nothing itself", async () => {
    // That the reading finds something: without a cache a page's hook asks
    // the client for the list and for a record, and with one for neither.
    const [plain, cached] = (await bothWays(TASK, CACHED)) ?? [];
    const hook = (resource: GeneratedResource | undefined): string =>
      (resource === undefined ? undefined : filesOf(resource).get("useTaskListPage.ts")) ?? "";

    expect([...new Set(reachedOnClient(hook(plain)))].sort()).toEqual([
      "create",
      "createFromCsv",
      "list",
      "listCsv",
      "read",
      "remove",
      "update",
    ]);
    expect(reachedOnClient(hook(cached))).toEqual(["listCsv"]);

    const asked: readonly Partial<ResourceRequest>[] = [
      CACHED,
      { ...CACHED, operations: ["list", "read"] },
      { ...CACHED, operations: ["list", "read", "update", "delete"] },
    ];

    await holds(anySchema, async (schema) => {
      const written = await Promise.all(asked.map((request) => made(schema, request)));

      written.forEach((outcome) => {
        if (outcome.kind !== "ok") return;

        const reached = [...filesOf(outcome.value)]
          .filter(([path]) => PAGE_HOOK.test(path))
          .flatMap(([, content]) => reachedOnClient(content));

        // A file to save is the one thing asked of the client itself.
        expect(reached.filter((method) => !NOT_KEPT.includes(method))).toEqual([]);
      });
    });
  });

  it("with a cache, every method of the client that reads is asked through it, but a file to save and a list that is followed", async () => {
    // What the reading of a client finds in one that does everything and is
    // followed, so that the exceptions are ones a client has.
    const followed = await made(
      {
        ...TASK,
        required: ["id", "title", "createdAt"],
        properties: {
          ...TASK.properties,
          createdAt: { type: "string", format: "date-time", readOnly: true },
        },
      },
      { ...CACHED, follow: true },
    );
    const files = followed.kind === "ok" ? filesOf(followed.value) : undefined;

    expect(readingMethods(files?.get("client.ts") ?? "")).toEqual([
      "list",
      "listCsv",
      "follow",
      "followOn",
      "read",
    ]);
    expect(askedMethods(files?.get(QUERIES) ?? "")).toEqual(["list", "read"]);

    const asked: readonly Partial<ResourceRequest>[] = [
      CACHED,
      { ...CACHED, operations: ["list"] },
      { ...CACHED, operations: ["list", "create"] },
    ];

    await holds(anySchema, async (schema) => {
      const written = await Promise.all(asked.map((request) => made(schema, request)));

      written.forEach((outcome) => {
        if (outcome.kind !== "ok") return;

        const queries = filesOf(outcome.value).get(QUERIES);
        const client = filesOf(outcome.value).get("client.ts");

        if (queries === undefined || client === undefined) return;

        expect(askedMethods(queries)).toEqual(
          readingMethods(client).filter((method) => !NOT_KEPT.includes(method)),
        );
      });
    });
  });

  it("with a cache, a write names what it makes stale: every answer the pages keep", async () => {
    await holds(anySchema, async (schema) => {
      const outcome = await made(schema, CACHED);
      const queries = outcome.kind === "ok" ? filesOf(outcome.value).get(QUERIES) : undefined;

      if (queries === undefined) return;

      // Every answer is kept under the one name a write then says.
      const keys = [...queries.matchAll(/^\s+(?:all|list|record): .*?(\[[^\]]*\])/gm)].map(
        ([, key]) => key ?? "",
      );

      expect(keys.length).toBeGreaterThan(0);
      expect(keys.filter((key) => !key.startsWith("[...EVERY,"))).toEqual([]);

      // One key is named apart, by a read asked through the cache: what is
      // held under the key it is about to ask is marked as no longer current,
      // so that the routes are asked whatever the clock says. It asks nothing
      // again, and is of that key alone.
      const marked =
        'void cache.invalidateQueries({ queryKey, exact: true, refetchType: "none" });';

      expect(queries.split(marked)).toHaveLength(2);

      if (toldMethods(queries).length === 0) {
        // Nothing writes, and nothing is told.
        expect(queries).not.toMatch(/cancelQueries/);
        expect(queries.match(/invalidateQueries\(/g)).toHaveLength(1);

        return;
      }

      // What is on its way is called off and what is held is asked for
      // again, both by that name, after every write the routes may have made.
      expect(queries).toContain("  await cache.cancelQueries({ queryKey: EVERY });");
      expect(queries).toContain("  void cache.invalidateQueries({ queryKey: EVERY });");
      expect(queries).toContain("    if (!UNSTORED.includes(reply.kind)) await told(cache);");
      // And by no narrower one anywhere, but for that marking.
      expect(queries.match(/(?:invalidate|cancel)Queries\(/g)).toHaveLength(3);
      // What the write called off for no hook is taken out, under the same
      // name: the library puts back the answer the write made stale.
      expect(queries.replace(/\s+/g, " ")).toContain(
        'cache.removeQueries({ queryKey: EVERY, fetchStatus: "idle", predicate: (query) => unread.includes(query) && query.getObserversCount() === 0, });',
      );
    });
  });

  it("with a cache, nothing written names anything a browser keeps, or anything the library stores a cache with", async () => {
    // The app's module, which is one text for every project.
    expect(emitDataProvider({ pages: "./pages" })).not.toMatch(STORES);
    // And that the reading finds what it is for.
    expect("window.sessionStorage.setItem(key, text)").toMatch(STORES);

    await holds(anySchema, async (schema) => {
      const outcome = await made(schema, CACHED);

      if (outcome.kind !== "ok") return;

      expect(
        [...filesOf(outcome.value)]
          .filter(([path]) => path === QUERIES || PAGE_HOOK.test(path))
          .filter(([, content]) => STORES.test(content))
          .map(([path]) => path),
      ).toEqual([]);
    });
  });

  it("with a cache, the module of queries imports React, the library and its own client, and nothing else", async () => {
    await holds(anySchema, async (schema) => {
      const outcome = await made(schema, CACHED);
      const queries = outcome.kind === "ok" ? filesOf(outcome.value).get(QUERIES) : undefined;

      // Not a state library, not a UI kit, not the form: which of those the
      // project chose is nothing a cache of what the routes answered knows.
      expect(
        importedBy(queries ?? "").filter(
          (from) => !["react", "@tanstack/react-query", "./client"].includes(from),
        ),
      ).toEqual([]);
    });
  });

  it("what is not asked for is left out, and what is still written is the same but for what named it", async () => {
    // Asking for less takes files away. Of the ones that stay, only two kinds
    // may read differently: the index, which lists what the folder holds, and
    // the page, which opens the form where there is one.
    const less: readonly Partial<ResourceRequest>[] = [
      { server: SERVED, openapi: true, listPage: DRAWN },
      { server: SERVED, openapi: true, form: FORMED },
      { server: SERVED, form: FORMED, listPage: DRAWN },
      { server: { api: "hono", client: "fetch" }, openapi: true, form: FORMED, listPage: DRAWN },
      { server: SERVED },
    ];

    await holds(anySchema, async (schema) => {
      const pairs = await Promise.all(less.map((asked) => bothWays(schema, asked)));

      expect(
        pairs.flatMap((pair) => {
          if (pair === undefined) return [];

          const [all, fewer] = pair;
          const page = all.listPage?.files.slice(0, 2) ?? [];

          return [
            // Nothing written that asking for everything does not write.
            ...[...filesOf(fewer).keys()].filter((path) => !filesOf(all).has(path)),
            ...differing(all, fewer).filter(
              (path) => filesOf(fewer).has(path) && path !== "index.ts" && !page.includes(path),
            ),
          ];
        }),
      ).toEqual([]);
    });
  });
});

/**
 * A task whose state has moves, and the same task with none: one schema but
 * for the table under `x-formation-moves`.
 */
const stated = (moves: boolean): JsonSchema => ({
  ...TASK,
  required: ["id", "title", "state"],
  properties: {
    ...TASK.properties,
    state: {
      type: "string",
      enum: ["open", "doing", "done"],
      default: "open",
      ...(moves ? { "x-formation-moves": { open: ["doing"], doing: ["done", "open"] } } : {}),
    },
  },
});

const MOVED = stated(true);

// The buttons of a record's moves are one more thing a page does, and the
// laws above are asked over schemas that have none. So they are asked again
// here of one that has, with what the buttons themselves change: the form,
// which is given the state where a page makes the moves.
describe("a record's moves change what makes them, and the other choices hold as they did", () => {
  it("the table of moves changes what refuses a move, what makes one, and the form that no longer does", async () => {
    const [without, withMoves] = (await Promise.all([made(stated(false)), made(MOVED)])).map(
      (outcome) => (outcome.kind === "ok" ? outcome.value : undefined),
    );

    // The service's side is what it was before a page made a move. On the
    // browser's: the page for one record and what it does, the form and the
    // list's page that now gives it the state, and what the list's page does.
    expect(
      without === undefined || withMoves === undefined
        ? undefined
        : [...differing(without, withMoves)]
            .map((path) => (path.startsWith(`${withMoves.form?.folder ?? ""}/`) ? "form" : path))
            .filter((path, at, all) => all.indexOf(path) === at)
            .sort(),
    ).toEqual([
      "TaskDetailsPage.tsx",
      "TaskListPage.tsx",
      "client.ts",
      "example.ts",
      "form",
      "handlers.ts",
      "openapi.ts",
      "repository.postgres.ts",
      "repository.ts",
      "useTaskDetailsPage.ts",
      "useTaskListPage.ts",
    ]);
  });

  it("the cache changes what the two pages do, and not the markup of the page that draws the buttons", async () => {
    const pair = await bothWays(MOVED, CACHED);

    expect(pair === undefined ? undefined : [...differing(...pair)].sort()).toEqual([
      "TaskListPage.tsx",
      "TaskListTable.tsx",
      QUERIES,
      "useTaskDetailsPage.ts",
      "useTaskListPage.ts",
    ]);
  });

  it("with a cache, a move is asked through it: the page asks its client for nothing itself", async () => {
    const [plain, cached] = (await bothWays(MOVED, CACHED)) ?? [];
    const hook = (resource: GeneratedResource | undefined): string =>
      (resource === undefined ? undefined : filesOf(resource).get("useTaskDetailsPage.ts")) ?? "";

    // That the reading finds something: without a cache the page asks the
    // client for the record and for the move.
    expect([...new Set(reachedOnClient(hook(plain)))].sort()).toEqual(["read", "revise"]);
    expect(reachedOnClient(hook(cached))).toEqual([]);
    // And the move is one of the writes that tell the cache.
    expect(
      toldMethods((cached === undefined ? undefined : filesOf(cached).get(QUERIES)) ?? ""),
    ).toContain("revise");
  });

  it("the UI kit changes what is drawn, and no file that is not markup, with a cache or without", async () => {
    const other = {
      form: { stack: { stateLibrary: "zustand", uiLibrary: "shadcn" } },
      listPage: { stack: { uiLibrary: "shadcn" } },
    } as const;
    const pairs = await Promise.all([
      bothWays(MOVED, { ...EVERYTHING, ...other }),
      bothWays(MOVED, { ...CACHED, ...other }, CACHED),
    ]);

    expect(pairs.map((pair) => pair !== undefined)).toEqual([true, true]);
    expect(
      pairs.flatMap((pair) =>
        pair === undefined ? [] : differing(...pair).filter((path) => !path.endsWith(".tsx")),
      ),
    ).toEqual([]);
    // That it is about the buttons too: the page that draws them is one of
    // the files a kit changes.
    expect(pairs.map((pair) => (pair === undefined ? [] : differing(...pair)))).toEqual(
      pairs.map(() => expect.arrayContaining(["TaskDetailsPage.tsx"])),
    );
  });

  it("the state library changes the form's own folder, and nothing outside it", async () => {
    const pairs = await Promise.all(
      STATES.map((stateLibrary) =>
        bothWays(MOVED, { ...EVERYTHING, form: { stack: { ...FORMED.stack, stateLibrary } } }),
      ),
    );

    expect(pairs.map((pair) => pair !== undefined)).toEqual(STATES.map(() => true));
    expect(
      pairs.flatMap((pair) =>
        pair === undefined
          ? []
          : differing(...pair).filter((path) => !path.startsWith(`${pair[0].form?.folder ?? ""}/`)),
      ),
    ).toEqual([]);
  });

  // The one place where asking for less changes a file that is still
  // written, and it is meant: a form asked for with no page is the only thing
  // that can make a move, so it keeps the state. With a page it is given it.
  it("a form asked for with no page is the form of a resource with no moves", async () => {
    const alone = { server: SERVED, form: FORMED };
    const [withMoves, without, beside] = (
      await Promise.all([made(MOVED, alone), made(stated(false), alone), made(MOVED)])
    ).map((outcome) => (outcome.kind === "ok" ? outcome.value : undefined));
    const formOf = (resource: GeneratedResource | undefined): readonly (readonly string[])[] =>
      resource === undefined
        ? []
        : [...filesOf(resource)].filter(([path]) =>
            path.startsWith(`${resource.form?.folder ?? ""}/`),
          );

    expect(formOf(withMoves).length).toBeGreaterThan(0);
    expect(formOf(withMoves)).toEqual(formOf(without));
    expect(formOf(beside)).not.toEqual(formOf(withMoves));
  });
});
