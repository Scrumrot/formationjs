import type { DocumentNode } from "graphql";
import { describe, expect, it, vi } from "vitest";

import {
  createApp as createGuarded,
  memoryRepositories as memoryGuarded,
} from "../guarded/src/app";
import { MAX_COST as GUARDED_COST } from "../guarded/src/graphql/graph";
import { createApp as createLinked, memoryRepositories as memoryLinked } from "../linked/src/app";
import { MAX_COST, MAX_DEPTH, MAX_DOCUMENT } from "../linked/src/graphql/graph";
import { SHAPES, unfolding } from "./graphql-shapes";
import { hosted } from "./serving";

// How far a document is walked before it is refused for what it would cost.
//
// A query is counted before anything is read for it, and the count is what
// keeps one request from being as much work as its sender likes. So the count
// itself has to be bounded: by the limit it is counting towards, and not by
// what the document unfolds to. This file holds that by counting, and not
// with a clock: every selection of a parsed document says so each time it is
// asked what kind it is, which the walk asks once of each selection it visits.
//
// It was written for a document that got past the first version of the walk.
// That one counted each selection inside another from nothing, so a fragment
// that unfolds to just under the limit, spread at each of 860 levels, was
// walked 860 times over: eight million visits for 8,000 characters, sent by
// nobody in particular, with no other request served meanwhile.

const walked = vi.hoisted(() => ({ visits: 0, selections: 0 }));

vi.mock("graphql", async (original) => {
  const graphql = await original<typeof import("graphql")>();
  const SELECTIONS: readonly string[] = [
    graphql.Kind.FIELD,
    graphql.Kind.INLINE_FRAGMENT,
    graphql.Kind.FRAGMENT_SPREAD,
  ];

  return {
    ...graphql,
    // The library's own parser, and then each selection of what it read made
    // to count the times it is asked its kind. Counted from nothing once the
    // document is handed over: reading it to do this asked each a few times.
    parse: (...given: Parameters<typeof graphql.parse>): DocumentNode => {
      const document = graphql.parse(...given);
      const found: object[] = [];

      graphql.visit(document, {
        enter: (node) => {
          if (SELECTIONS.includes(node.kind)) found.push(node);
        },
      });
      found.forEach((node) => {
        const { kind } = node as Readonly<{ kind: string }>;

        Object.defineProperty(node, "kind", {
          enumerable: true,
          get: () => {
            walked.visits += 1;

            return kind;
          },
        });
      });
      walked.selections = found.length;
      walked.visits = 0;

      return document;
    },
  };
});

const OVER =
  "Asks for more than 10000 fields in all, counting each for every record it is asked of";

describe("the walk that counts what a query would cost", () => {
  it.each(SHAPES)("stops at the limit for %s", async (_shape, document) => {
    const { ask } = await hosted(
      createLinked(memoryLinked(), undefined, undefined, () => undefined),
    );

    expect(document.length).toBeLessThanOrEqual(MAX_DOCUMENT);

    const answer = await ask("/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: document }),
    });

    expect(answer.status).toBe(422);
    expect(await answer.json()).toMatchObject({
      errors: [{ extensions: { issues: [{ path: "query", message: OVER }] } }],
    });
    // Every visit counts one at the least, so the visit that takes the count
    // past the limit is the last there is: the limit and one.
    expect(walked.visits).toBeGreaterThan(0);
    expect(walked.visits).toBeLessThanOrEqual(MAX_COST + 1);
  });

  it.each(SHAPES)(
    "stops there in a project that puts a refusal on record, for %s",
    async (_shape, document) => {
      const { ask } = await hosted(
        createGuarded(memoryGuarded(), undefined, undefined, () => undefined),
      );
      const answer = await ask("/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: document }),
      });

      expect(answer.status).toBe(422);
      // What was asked of `Query` is read for the record besides: the
      // operation's own selections and each fragment's, once each and at
      // most three looks at one.
      expect(walked.visits).toBeLessThanOrEqual(GUARDED_COST + 1 + 3 * walked.selections);
    },
  );

  it("counts a visit under a page for every record of the page, and stops as soon", async () => {
    const { ask } = await hosted(
      createLinked(memoryLinked(), undefined, undefined, () => undefined),
    );
    // Each `id` here is asked of 200 records, so the fifty-first is over.
    const document = `{teams(limit:200){items{${"...{id}".repeat(900)}}}}`;
    const answer = await ask("/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: document }),
    });

    expect(await answer.json()).toMatchObject({
      errors: [{ extensions: { issues: [{ path: "query", message: OVER }] } }],
    });
    // `teams`, `items`, and then an inline fragment and an `id` at a time.
    expect(walked.visits).toBeLessThanOrEqual(2 + MAX_COST / 200 + 2);
  });

  it.each([
    [
      "a project that keeps no record of reads",
      () => createLinked(memoryLinked(), undefined, undefined, () => undefined),
      1,
    ],
    [
      "a project that puts a refusal on record",
      () => createGuarded(memoryGuarded(), undefined, undefined, () => undefined),
      2,
    ],
  ])(
    "goes no further into fragments written inside one another than a query may have them, in %s",
    async (_project, app, walks) => {
      const { ask } = await hosted(app());
      // As many as a document has room for, which is as many calls deep as a
      // walk that follows them all goes: 1,597, and a field in the last.
      const document = `{${"...{".repeat(1_597)}x${"}".repeat(1_597)}}`;

      expect(document.length).toBeLessThanOrEqual(MAX_DOCUMENT);
      expect(document.length).toBeGreaterThan(MAX_DOCUMENT - 15);

      const answer = await ask("/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: document }),
      });

      expect(await answer.json()).toMatchObject({
        errors: [
          {
            extensions: {
              issues: [
                { path: "query", message: "Has more than 12 fragments written inside one another" },
              ],
            },
          },
        ],
      });
      // A walk looks at the twelve it goes into and at the one it does not:
      // the count, and where a refusal goes on record the walk for that.
      expect(walked.visits).toBeGreaterThan(0);
      expect(walked.visits).toBeLessThanOrEqual(walks * (MAX_DEPTH + 1));
    },
  );

  it("walks a document that passes once, however its fragments are spread", async () => {
    const { ask } = await hosted(
      createLinked(memoryLinked(), undefined, undefined, () => undefined),
    );
    // Unfolds to 2,000 visits or so, which is under the limit: counted, and
    // then checked against the schema, where it is refused for its names.
    const document = `${unfolding([4, 5, 10, 10])}{...a}`;
    const answer = await ask("/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: document }),
    });

    expect(await answer.json()).toMatchObject({
      errors: [{ extensions: { issues: [{ path: "query", message: "Does not fit the schema" }] } }],
    });
  });
});
