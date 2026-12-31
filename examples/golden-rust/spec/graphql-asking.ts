import { expect } from "vitest";

import type { Json } from "./agreement";
import { sentAs } from "./agreement";
import type { Request } from "./graphql-requests";
import {
  ANSWERED,
  LISTED,
  NO_DOCUMENT,
  NO_FIT,
  NO_REQUEST,
  NO_RUN,
  NO_VALUE,
} from "./graphql-requests";
import type { Ask } from "./serving";

// How the GraphQL specs ask: the records the requests of `graphql-requests.ts`
// read, how one is sent, and what is kept of its answer to be compared.

/** Each key a server minted, by what stands for it in a request. */
export type Keys = Readonly<Record<string, string>>;

export const JSON_TYPE = { "content-type": "application/json" };

/** A text with each key a server minted put back as what stands for it. */
export const named = (keys: Keys, text: string): string =>
  Object.entries(keys).reduce((said, [name, key]) => said.replaceAll(key, name), text);

/** Makes a record over its route, and answers it as it was stored. */
export const made = async (
  ask: Ask,
  path: string,
  record: Json,
): Promise<Readonly<Record<string, unknown>>> => {
  const answer = await ask(path, {
    method: "POST",
    headers: JSON_TYPE,
    body: sentAs(record),
  });

  expect([path, answer.status]).toEqual([path, 201]);

  return (await answer.json()) as Readonly<Record<string, unknown>>;
};

/** The records the requests read. */
export const staffed = async (ask: Ask): Promise<Keys> => {
  const keyOf = async (path: string, record: Json): Promise<string> =>
    String((await made(ask, path, record))["id"]);

  await made(ask, "/badges", { code: "B-1", colour: "red" });
  await made(ask, "/badges", { code: "B-2" });
  await made(ask, "/badges", { code: "a/b", colour: "both" });
  await made(ask, "/desks", { number: 7, floor: 2 });
  await made(ask, "/desks", { number: 30, floor: 1 });
  await made(ask, "/desks", { number: 20 });

  const core = await keyOf("/teams", { name: "Core \u{1f600} \u{e9}" });
  const ada = await keyOf("/members", {
    name: "Ada",
    teamId: core,
    mentorId: null,
    badgeCode: "B-1",
    deskNumber: 7,
  });
  const bob = await keyOf("/members", {
    name: "Bob",
    teamId: core,
    mentorId: ada,
    deskNumber: null,
  });
  const cyd = await keyOf("/members", { name: "Cyd", teamId: core, mentorId: bob });

  // Where a page of one desk ends, in each of two orders.
  const [byNumber = "", byFloor = ""] = await inTurn(["number", "floor"], async (sort) => {
    const page = await ask(`/desks?limit=1&sort=${sort}`, {});

    return String(((await page.json()) as Readonly<{ next?: string }>).next);
  });

  expect([byNumber, byFloor].every((cursor) => cursor.length > 10)).toBe(true);

  return {
    "<core>": core,
    "<ada>": ada,
    "<bob>": bob,
    "<cyd>": cyd,
    "<by-number>": byNumber,
    "<by-floor>": byFloor,
  };
};

/** What a request was answered: all of it that means anything, its body to the character. */
export type Said = Readonly<{
  status: number;
  type: string | null;
  cache: string | null;
  /** What to come back with, where the service could not tell who was asking. */
  challenge: string | null;
  body: string;
}>;

/** That, and the id the answer says its request was given: each server's own, so apart. */
export type Named = Readonly<{ said: Said; request: string | null }>;

export const askedBy = async (
  ask: Ask,
  keys: Keys,
  body: string,
  headers: Readonly<Record<string, string>> = JSON_TYPE,
): Promise<Named> => {
  const answer = await ask("/graphql", {
    method: "POST",
    headers,
    // In bytes, which have no type of their own to be sent under.
    body: new TextEncoder().encode(
      Object.entries(keys).reduce((text, [name, key]) => text.replaceAll(name, key), body),
    ),
  });
  const text = await answer.text();

  return {
    said: {
      status: answer.status,
      type: answer.headers.get("content-type"),
      cache: answer.headers.get("cache-control"),
      challenge: answer.headers.get("www-authenticate"),
      body: named(keys, text),
    },
    request: answer.headers.get("x-request-id"),
  };
};

export const asked = async (...asking: Parameters<typeof askedBy>): Promise<Said> =>
  (await askedBy(...asking)).said;

/** One thing after another, each answered before the next is asked. */
export const inTurn = <T, R>(
  all: readonly T[],
  one: (each: T) => Promise<R>,
): Promise<readonly R[]> =>
  all.reduce<Promise<readonly R[]>>(
    async (before, each) => [...(await before), await one(each)],
    Promise.resolve([]),
  );

const LOCATIONS = /"locations":\[[^\]]*\]/g;

/** The TypeScript service's answer with the place in it that the Rust one says. */
export const withPlace = (said: Said, { at }: Request): Said => {
  if (at === undefined) return said;

  const body = said.body.replace(LOCATIONS, `"locations":[{"line":${at[0]},"column":${at[1]}}]`);

  // One that no longer differs is not to be kept as one that does.
  expect(body).not.toBe(said.body);

  return { ...said, body };
};

export const GROUPS: readonly (readonly [string, readonly Request[]])[] = [
  ["a query that is run", ANSWERED],
  ["a query that asks for a list", LISTED],
  ["a body that is no request", NO_REQUEST],
  ["text that is no document", NO_DOCUMENT],
  ["a document the schema cannot answer", NO_FIT],
  ["a document that is not run", NO_RUN],
  ["a variable that does not hold what it has to", NO_VALUE],
];
