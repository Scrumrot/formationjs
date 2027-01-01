import { composeServices } from "@theguild/federation-composition";
import { parse } from "graphql";
import { expect } from "vitest";

import type { Keys, Said } from "../../golden-rust/spec/graphql-asking";
import { askedBy, JSON_TYPE, named, staffed } from "../../golden-rust/spec/graphql-asking";
import type { Audit, AuditEntry, Identify } from "../joined/hono/src/app";
import {
  createApp as createTalks,
  memoryRepositories as memoryTalks,
} from "../joined/talks/src/app";
import type { Ask } from "./serving";

// The services of `joined/` as the specs of a subgraph serve and ask them: by a
// gateway's own queries (`subgraph.test.ts`), and through a gateway that is run
// (`gateway.test.ts`).

export type Headers = Readonly<Record<string, string>>;

export const as = (subject: string, ...roles: readonly string[]): Headers => ({
  "x-golden-caller": subject,
  "x-golden-roles": roles.join(","),
});

export const BOTH = as("bo", "auditor", "clerk");

/** The callers the Rust specs ask as (`graphql-services.ts`), by the same names. */
export const CALLERS: readonly (readonly [name: string, headers: Headers, caller: unknown])[] = [
  ["nobody", {}, { kind: "anonymous" }],
  ["a caller with no role", as("sam"), { kind: "identified", subject: "sam", roles: [] }],
  ["a clerk", as("cleo", "clerk"), { kind: "identified", subject: "cleo", roles: ["clerk"] }],
  ["an auditor", as("ada", "auditor"), { kind: "identified", subject: "ada", roles: ["auditor"] }],
  [
    "a clerk who is an auditor",
    BOTH,
    { kind: "identified", subject: "bo", roles: ["auditor", "clerk"] },
  ],
];

export const identify: Identify = async (header) => {
  const subject = header("x-golden-caller");

  return subject === undefined
    ? { kind: "anonymous" }
    : {
        kind: "identified",
        subject,
        roles: (header("x-golden-roles") ?? "").split(",").filter((role) => role !== ""),
      };
};

export type Service = Readonly<{ ask: Ask; entries: AuditEntry[]; asked: string[] }>;

/**
 * An app with what it has put on record, and each time it asked who was calling.
 * `known` is how it finds that out: by the headers above, unless a spec says.
 */
export const serving = async (
  made: (identify: Identify, audit: Audit) => Promise<Ask>,
  known: Identify = identify,
): Promise<Service> => {
  const entries: AuditEntry[] = [];
  const asked: string[] = [];

  return {
    entries,
    asked,
    ask: await made(
      (header) => {
        asked.push("who");

        return known(header);
      },
      (entry) => {
        entries.push(entry);
      },
    ),
  };
};

/** The records the requests read, made by somebody who may, and nothing of it on record. */
export const filled = async (service: Service, maker: Headers = BOTH): Promise<Keys> => {
  const keys = await staffed((path, init) =>
    service.ask(path, {
      ...init,
      headers: { ...(init?.headers as Headers | undefined), ...maker },
    }),
  );

  service.entries.length = 0;
  service.asked.length = 0;

  return keys;
};

export const asking = async (
  service: Service,
  keys: Keys,
  body: unknown,
  headers: Headers = BOTH,
): Promise<Said> =>
  (
    await askedBy(service.ask, keys, typeof body === "string" ? body : JSON.stringify(body), {
      ...JSON_TYPE,
      ...headers,
    })
  ).said;

/** An entry with nothing in it of when it was, or of which request. */
export const bare = (keys: Keys, entry: AuditEntry): unknown =>
  JSON.parse(
    named(
      keys,
      JSON.stringify(
        Object.fromEntries(
          Object.entries(entry).filter(([name]) => !["at", "request", "peer"].includes(name)),
        ),
      ),
    ),
  );

export const inOrder = (entries: readonly unknown[]): readonly string[] =>
  entries.map((entry) => JSON.stringify(entry)).sort();

/** The second service: threads, each given to the callers it lists. */
export const talks = (known: Identify = identify): Promise<Service> =>
  serving(async (who, audit) => {
    const app = createTalks(memoryTalks(), undefined, who, audit);

    return async (path, init) => app.request(path, init);
  }, known);

export const SERVICE_ASKED = { query: "query SubgraphIntrospectQuery { _service { sdl } }" };

/** The text a service answers a gateway that means to compose it, asked by nobody in particular. */
export const sdlOf = async (service: Service): Promise<string> => {
  const { status, body } = await asking(service, {}, SERVICE_ASKED, {});

  expect(status).toBe(200);

  return (JSON.parse(body) as Readonly<{ data: Readonly<{ _service: Readonly<{ sdl: string }> }> }>)
    .data._service.sdl;
};

export const composed = (services: Readonly<Record<string, string>>) =>
  composeServices(
    Object.entries(services).map(([name, sdl]) => ({
      name,
      typeDefs: parse(sdl),
      url: `http://${name}.invalid/graphql`,
    })),
  );

export const codesOf = (result: ReturnType<typeof composed>): readonly unknown[] =>
  (result.errors ?? []).map((error) => error.extensions["code"]);
