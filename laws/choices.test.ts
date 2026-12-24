import type { StateLibraryId } from "@formationjs/registry";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { GeneratedResource, ResourceRequest } from "../packages/cli/src/resource.js";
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
 * Everything, with the pages reading through one cache. The library is one
 * the registry does not yet let a project name: these laws ask the generator
 * itself, which writes with what it is handed, so that what a project gets on
 * the day the name is let through has been held to them since before it.
 */
const CACHED: Partial<ResourceRequest> = { ...EVERYTHING, data: { library: "tanstack-query" } };

/** The module a resource's pages read through, where the project keeps a cache. */
const QUERIES = "queries.ts";

/** The two hooks that say what a page does: the list's and one record's. */
const PAGE_HOOK = /^use\w+(List|Details)Page\.ts$/;

/** A plain resource every law here can be asked of: one that is always generated from. */
const TASK: JsonSchema = {
  title: "Task",
  type: "object",
  required: ["id", "title"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    title: { type: "string", minLength: 1 },
    done: { type: "boolean" },
  },
};

/** Every module a text imports, each once. */
const importedBy = (source: string): readonly string[] => [
  ...new Set([...source.matchAll(/^import [^;]*? from "([^"]+)";$/gm)].map(([, from]) => from)),
];

const WRITING = ["POST", "PUT", "PATCH", "DELETE"];

/**
 * The methods of a generated client that write, read off the client's own
 * text and not off anything the generator said of it: a method writes when a
 * request it makes is not a GET. The request's method is a string in the
 * method's own body, or in the body of a function declared in the client
 * that it calls (a file of records is sent by one).
 */
const writingMethods = (client: string): readonly string[] => {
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
    ts.isPropertyAssignment(member) && sends(member.initializer, true)
      ? [member.name.getText(source)]
      : [],
  );
};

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
    // and these three are what came out different.
    const plain = await bothWays(TASK, CACHED);

    expect(plain === undefined ? undefined : [...differing(...plain)].sort()).toEqual([
      QUERIES,
      "useTaskDetailsPage.ts",
      "useTaskListPage.ts",
    ]);

    await holds(anySchema, async (schema) => {
      const pair = await bothWays(schema, CACHED);

      if (pair === undefined) return;

      const [without, cached] = pair;

      // The routes, the client, the form, the markup of both pages and the
      // folder's index are one text with a cache or without.
      expect(
        differing(without, cached).filter((path) => path !== QUERIES && !PAGE_HOOK.test(path)),
      ).toEqual([]);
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
