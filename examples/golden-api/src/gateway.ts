import { createRequire } from "node:module";

import type { GraphQLSchema } from "graphql";
import { expect } from "vitest";

import type { Keys } from "../../golden-rust/spec/graphql-asking";
import { named } from "../../golden-rust/spec/graphql-asking";
import type { Headers } from "./joined";

// A gateway as the specs run one: over services that are all TypeScript's and in
// process (`gateway.test.ts`), and over one in each language (`supergraph.test.ts`).

// The gateway and the service written by hand are both built with the copy of
// `graphql` the gateway's library loads, which is not the copy the tests' own
// imports are given: a schema made with one cannot be run with the other. Nothing
// but text goes between them and the generated services, as between processes.
const load = createRequire(import.meta.url);
const { getStitchedSchemaFromSupergraphSdl } = load(
  "@graphql-tools/federation",
) as typeof import("@graphql-tools/federation");
const { buildSchema, graphql } = load("graphql") as typeof import("graphql");

// ---- A service written by hand -------------------------------------------------------------

/** The text of one without what only composing reads: its first line, and its keys. */
export const unkeyed = (sdl: string): string =>
  sdl.replace(/^.*\n/, "").replace(/ @key\([^)]*\)/g, "");

export const runnable = (text: string): GraphQLSchema => buildSchema(text);

/** What it answers a request, which is handed to it as the library made it. */
export const answering =
  (schema: GraphQLSchema, rootValue: unknown) =>
  async (init: RequestInit): Promise<Response> => {
    const { query, variables } = JSON.parse(String(init.body)) as Readonly<{
      query: string;
      variables?: Readonly<Record<string, unknown>>;
    }>;

    return Response.json(
      await graphql({ schema, source: query, rootValue, variableValues: variables ?? {} }),
    );
  };

// ---- The gateway ---------------------------------------------------------------------------

/** What a service was sent: its query on one line, its variables, and the status it answered. */
export type Sent = Readonly<{ to: string; query: string; variables?: unknown; status: number }>;

export type Answered = Readonly<{
  data?: unknown;
  errors?: readonly Readonly<{
    message: string;
    path?: readonly unknown[];
    extensions?: unknown;
  }>[];
}>;

/** A text with what stands for each key a service minted put back as the key. */
export const minted = (keys: Keys, text: string): string =>
  Object.entries(keys).reduce((said, [mark, key]) => said.replaceAll(mark, key), text);

/**
 * The gateway over a composed schema. `answeredBy` is how each service is asked, by
 * the name it was composed under. What is asked and what is answered have each key a
 * service minted as what stands for it, and `sent` is what the last query came to.
 */
export const gatewayOver = (
  supergraphSdl: string,
  keys: Keys,
  answeredBy: (to: string, init: RequestInit) => Promise<Response>,
): Readonly<{
  sent: readonly Sent[];
  /** What a caller is answered. The headers are the ones the gateway passes on to every service. */
  ask: (query: string, headers: Headers) => Promise<Answered>;
}> => {
  const sent: Sent[] = [];
  const schema = getStitchedSchemaFromSupergraphSdl({
    supergraphSdl,
    httpExecutorOpts: ({ name }) => ({
      headers: (request) => (request?.context as Headers | undefined) ?? {},
      fetch: async (_url, init) => {
        const to = name.toLowerCase();
        const answer = await answeredBy(to, init as RequestInit);
        const { query, variables } = JSON.parse(named(keys, String(init?.body))) as Readonly<{
          query: string;
          variables?: unknown;
        }>;

        sent.push({
          to,
          query: query.replace(/\s+/g, " ").trim(),
          ...(variables === undefined ? {} : { variables }),
          status: answer.status,
        });

        return answer;
      },
    }),
  });

  return {
    sent,
    ask: async (query, headers) => {
      sent.length = 0;

      return JSON.parse(
        named(
          keys,
          JSON.stringify(
            await graphql({ schema, source: minted(keys, query), contextValue: headers }),
          ),
        ),
      ) as Answered;
    },
  };
};

// ---- What the library says -------------------------------------------------------------------

/** The query the library asks records by their keys with, around what it asks of them. */
export const entities = (selection: string): string =>
  `query($representations:[_Any!]!){_entities(representations:$representations){${selection}}}`;

/** What the library says where a record is null and its field may not be: its own words, and not the service's. */
export const nothingAt = (field: string, ...path: readonly (string | number)[]): unknown =>
  expect.objectContaining({
    message: `Cannot return null for non-nullable field ${field}.`,
    path,
  });
