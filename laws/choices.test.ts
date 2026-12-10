import type { StateLibraryId } from "@formationjs/registry";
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
): Promise<readonly [GeneratedResource, GeneratedResource] | undefined> => {
  const [one, two] = await Promise.all([made(schema), made(schema, other)]);

  return one.kind === "ok" && two.kind === "ok" ? [one.value, two.value] : undefined;
};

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
