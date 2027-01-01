import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

import type { Keys } from "../../golden-rust/spec/graphql-asking";
import { JSON_TYPE, named } from "../../golden-rust/spec/graphql-asking";
import { BY_CALLER, onRecord, SAID } from "../../golden-rust/spec/subgraph-requests";
import { createApp, memoryRepositories } from "../joined/hono/src/app";
import type { AuditEntry, Identify } from "../joined/hono/src/app";
import { MAX_CALLS } from "../joined/hono/src/graphql/graph";
import type { Headers, Service } from "./joined";
import {
  as,
  bare,
  BOTH,
  CALLERS,
  codesOf,
  composed,
  filled,
  identify,
  inOrder,
  sdlOf,
  serving,
  talks,
} from "./joined";

// A gateway that is run over generated subgraphs: `@graphql-tools/federation`,
// which plans a query over the composed schema and asks each service its part.
//
// Three services are behind it. Two are generated (`joined/hono`, here `staff`,
// and `joined/talks`) and one is written by hand (`rota`), which holds keys of the
// first one's records and adds a field to one of its types. So the gateway has to
// ask for records by their keys, and nobody here wrote the query it does that with.
//
// Every request is the library's own HTTP request, handed to the app in process:
// no port is opened. What each service was sent is held beside what the gateway
// answered, since a gateway that asked for the wrong thing may answer the right one,
// and so is what went on record, which says what was read and as whom.
//
// A gateway passes on who is calling in `Authorization` and nothing else, so the
// services here tell their callers by that header.

// The gateway and the service written by hand are both built with the copy of
// `graphql` the gateway's library loads, which is not the copy the tests' own
// imports are given: a schema made with one cannot be run with the other. Nothing
// but text goes between them and the generated services, as between processes.
const load = createRequire(import.meta.url);
const { getStitchedSchemaFromSupergraphSdl } = load(
  "@graphql-tools/federation",
) as typeof import("@graphql-tools/federation");
const { buildSchema, graphql } = load("graphql") as typeof import("graphql");

// ---- Who is calling, as a gateway passes it on ------------------------------------------

/** A caller's headers as the one header a gateway is told to pass on. */
const bearer = (headers: Headers): Headers =>
  headers["x-golden-caller"] === undefined
    ? {}
    : { authorization: `Bearer ${headers["x-golden-caller"]}:${headers["x-golden-roles"] ?? ""}` };

const byBearer: Identify = (header) => {
  const [, subject, roles] = /^Bearer ([^:]*):(.*)$/.exec(header("authorization") ?? "") ?? [];

  return identify((name) => (name === "x-golden-caller" ? subject : roles));
};

// ---- The service written by hand ---------------------------------------------------------

const ROTA = `extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])
  type Team @key(fields: "id") { id: ID! shifts: Int! }
  type Badge @key(fields: "code", resolvable: false) { code: ID! }
  type Desk @key(fields: "number", resolvable: false) { number: Float! }
  type Member @key(fields: "id", resolvable: false) { id: ID! }
  type Shift { day: String! team: Team badge: Badge desk: Desk member: Member }
  type Query { rota: [Shift!]! }`;

/** What it runs: that text without what only composing reads, and what a gateway asks besides. */
const ROTA_RUN = buildSchema(`${ROTA.replace(/^.*\n/, "").replace(/ @key\([^)]*\)/g, "")}
  scalar _Any union _Entity = Team
  extend type Query { _entities(representations: [_Any!]!): [_Entity]! }`);

/** A shift, by the keys of what it is of. A reference is to a key, whether or not anything has it. */
type Shift = Readonly<{
  day: string;
  team?: string;
  badge?: string;
  desk?: number;
  member?: string;
}>;

/** So many shifts have a team. Each team's is its own, so one cannot be answered for another. */
const SHIFTS = 3;

const rotaOf = (shifts: readonly Shift[]) => ({
  rota: () =>
    shifts.map(({ day, team, badge, desk, member }) => ({
      day,
      ...(team === undefined ? {} : { team: { id: team, shifts: SHIFTS } }),
      ...(badge === undefined ? {} : { badge: { code: badge } }),
      ...(desk === undefined ? {} : { desk: { number: desk } }),
      ...(member === undefined ? {} : { member: { id: member } }),
    })),
  _entities: ({
    representations,
  }: Readonly<{ representations: readonly Readonly<Record<string, unknown>>[] }>) =>
    representations.map((one) => ({ ...one, shifts: SHIFTS })),
});

// ---- The gateway ---------------------------------------------------------------------------

/** What a service was sent: its query on one line, its variables, and the status it answered. */
type Sent = Readonly<{ to: string; query: string; variables?: unknown; status: number }>;

type Answered = Readonly<{
  data?: unknown;
  errors?: readonly Readonly<{
    message: string;
    path?: readonly unknown[];
    extensions?: unknown;
  }>[];
}>;

type Gateway = Readonly<{
  keys: Keys;
  staff: Service;
  talking: Service;
  sent: Sent[];
  /** What a caller is answered, with each key the service minted as what stands for it. */
  ask: (query: string, caller?: Headers) => Promise<Answered>;
  /** What the generated service put on record since it was last asked. */
  recorded: () => readonly unknown[];
}>;

const onRecordOf = (keys: Keys, entries: readonly AuditEntry[]): readonly unknown[] =>
  entries.map((entry) => bare(keys, entry));

const gateway = async (shifts: readonly Shift[] = []): Promise<Gateway> => {
  const staff = await serving(async (who, audit) => {
    const app = createApp(memoryRepositories(), undefined, who, audit);

    return async (path, init) => app.request(path, init);
  }, byBearer);
  const talking = await talks(byBearer);
  const keys = await filled(staff, bearer(BOTH));
  const minted = (text: string): string =>
    Object.entries(keys).reduce((said, [mark, key]) => said.replaceAll(mark, key), text);
  const result = composed({
    staff: await sdlOf(staff),
    talks: await sdlOf(talking),
    rota: ROTA,
  });

  expect(codesOf(result)).toEqual([]);

  const sent: Sent[] = [];
  const root = rotaOf(JSON.parse(minted(JSON.stringify(shifts))) as readonly Shift[]);
  const answeredBy = async (to: string, init: RequestInit): Promise<Response> => {
    if (to === "staff") return staff.ask("/graphql", init);
    if (to === "talks") return talking.ask("/graphql", init);

    const { query, variables } = JSON.parse(String(init.body)) as Readonly<{
      query: string;
      variables?: Readonly<Record<string, unknown>>;
    }>;

    return Response.json(
      await graphql({
        schema: ROTA_RUN,
        source: query,
        rootValue: root,
        variableValues: variables ?? {},
      }),
    );
  };
  const schema = getStitchedSchemaFromSupergraphSdl({
    supergraphSdl: result.supergraphSdl ?? "",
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
    keys,
    staff,
    talking,
    sent,
    ask: async (query, caller = BOTH) => {
      sent.length = 0;
      staff.entries.length = 0;

      return JSON.parse(
        named(
          keys,
          JSON.stringify(
            await graphql({ schema, source: minted(query), contextValue: bearer(caller) }),
          ),
        ),
      ) as Answered;
    },
    recorded: () => onRecordOf(keys, staff.entries),
  };
};

const CORE = "Core \u{1f600} \u{e9}";
const NOT_THERE = "00000000-0000-4000-8000-000000000000";
const BO = { kind: "identified", subject: "bo", roles: ["auditor", "clerk"] };

/** A read as it goes on record, by a caller who may read all there is. */
const read = (resource: string, key: string, status = 200): unknown => ({
  resource,
  operation: "read",
  key,
  // A badge is anybody's to read, and its handler is told of no caller.
  ...(resource === "badges" ? {} : { caller: BO }),
  status,
});

/** The query the library asks records by their keys with, around what it asks of them. */
const entities = (selection: string): string =>
  `query($representations:[_Any!]!){_entities(representations:$representations){${selection}}}`;

const team = (id: string) => ({ __typename: "Team", id });
const badge = (code: string) => ({ __typename: "Badge", code });
const desk = (number: number) => ({ __typename: "Desk", number });
const member = (id: string) => ({ __typename: "Member", id });

/** What the library says where a record is null and its field may not be: its own words, and not the service's. */
const nothingAt = (field: string, ...path: readonly (string | number)[]): unknown =>
  expect.objectContaining({
    message: `Cannot return null for non-nullable field ${field}.`,
    path,
  });

// Two shifts of records there are, and one of records there are not.
const WEEK: readonly Shift[] = [
  { day: "mon", team: "<core>", badge: "B-1", desk: 7, member: "<ada>" },
  { day: "tue", team: NOT_THERE, badge: "B-9", desk: 30, member: "<bob>" },
  { day: "wed", team: "<core>", badge: "B-2" },
];

// ---- What is asked through it ------------------------------------------------------------------

describe("a gateway over generated subgraphs", () => {
  it("answers a field of one service, and asks the others nothing", async () => {
    const { ask, sent, recorded } = await gateway();

    expect(await ask('{ team(id: "<core>") { name } }')).toEqual({
      data: { team: { name: CORE } },
    });
    // The type and the key are the gateway's own, asked for whatever its caller did.
    expect(sent).toEqual([
      { to: "staff", query: '{team(id:"<core>"){name __typename id}}', status: 200 },
    ]);
    expect(recorded()).toEqual([read("teams", "<core>")]);
  });

  it("answers fields of two services in one query, each as whoever is calling", async () => {
    const { ask, sent, recorded, talking } = await gateway();
    const { id } = (await (
      await talking.ask("/threads", {
        method: "POST",
        headers: { ...JSON_TYPE, ...bearer(as("ada")) },
        body: JSON.stringify({ subject: "ada's", members: ["ada"] }),
      })
    ).json()) as Readonly<{ id: string }>;
    const query = `{ badge(id: "B-1") { colour } thread(id: "${id}") { subject } }`;

    talking.entries.length = 0;
    expect(await ask(query, as("ada"))).toEqual({
      data: { badge: { colour: "red" }, thread: { subject: "ada's" } },
    });
    expect([...sent].sort((one, other) => one.to.localeCompare(other.to))).toEqual([
      { to: "staff", query: '{badge(id:"B-1"){colour __typename code}}', status: 200 },
      { to: "talks", query: `{thread(id:"${id}"){subject __typename id}}`, status: 200 },
    ]);
    expect(recorded()).toEqual([read("badges", "B-1")]);
    // The same of somebody it was not given to: null, and nothing said of it.
    expect(await ask(query, as("eve"))).toEqual({
      data: { badge: { colour: "red" }, thread: null },
    });
    expect(talking.entries.map(({ key, status }) => [key, status])).toEqual([
      [id, 200],
      [id, 404],
    ]);
  });

  it("asks for records another service holds the keys of, and has null for a key that is not there", async () => {
    const { ask, sent, recorded } = await gateway(WEEK);

    expect(await ask("{ rota { day team { name } } }")).toEqual({
      data: {
        rota: [
          { day: "mon", team: { name: CORE } },
          { day: "tue", team: null },
          { day: "wed", team: { name: CORE } },
        ],
      },
      // Of the record that is not there the service says null and no error. A name is
      // never null, so the library says this of it.
      errors: [nothingAt("Team.name", "rota", 1, "team", "name")],
    });
    expect(sent).toEqual([
      { to: "rota", query: "{rota{day team{__typename id}}}", status: 200 },
      {
        to: "staff",
        query: entities("...on Team{name}"),
        variables: { representations: [team("<core>"), team(NOT_THERE)] },
        status: 200,
      },
    ]);
    expect(recorded()).toEqual([read("teams", "<core>"), read("teams", NOT_THERE, 404)]);
  });

  it("passes on the names its caller gave, of records and of the records they point at", async () => {
    const { ask, sent, recorded } = await gateway(WEEK.slice(0, 2));

    expect(await ask("{ rota { member { called: name unit: team { title: name } } } }")).toEqual({
      data: {
        rota: [
          { member: { called: "Ada", unit: { title: CORE } } },
          { member: { called: "Bob", unit: { title: CORE } } },
        ],
      },
    });
    expect(sent.slice(1)).toEqual([
      {
        to: "staff",
        query: entities("__typename ...on Member{called:name unit:team{__typename title:name id}}"),
        variables: { representations: [member("<ada>"), member("<bob>")] },
        status: 200,
      },
    ]);
    expect(inOrder(recorded())).toEqual(
      inOrder([read("members", "<ada>"), read("members", "<bob>"), read("teams", "<core>")]),
    );
  });

  it("makes names of its own for fields of several types under one name", async () => {
    const { ask, sent, recorded } = await gateway(WEEK.slice(0, 1));

    expect(
      await ask(
        "{ rota { team { is: name } badge { is: colour } desk { is: floor } member { is: name } } }",
      ),
    ).toEqual({
      data: {
        rota: [
          { team: { is: CORE }, badge: { is: "red" }, desk: { is: 2 }, member: { is: "Ada" } },
        ],
      },
    });
    expect(sent.slice(1)).toEqual([
      {
        to: "staff",
        query: entities(
          "...on Team{a0_is:name}...on Badge{a1_is:colour}...on Desk{a2_is:floor}...on Member{a3_is:name}",
        ),
        variables: {
          representations: [team("<core>"), badge("B-1"), desk(7), member("<ada>")],
        },
        status: 200,
      },
    ]);
    expect(inOrder(recorded())).toEqual(
      inOrder([
        read("teams", "<core>"),
        read("badges", "B-1"),
        read("desks", "7"),
        read("members", "<ada>"),
      ]),
    );
  });

  // The library asks for the key and the type of a record under their own names,
  // whatever its caller called them. So a caller who renames one has it asked for
  // twice, and that has to be answered.
  it("has the key and the type of a record for itself, beside what its caller called them", async () => {
    const { ask, sent } = await gateway();

    expect(await ask('{ team(id: "<core>") { ref: id kind: __typename shifts } }')).toEqual({
      data: { team: { ref: "<core>", kind: "Team", shifts: SHIFTS } },
    });
    expect(sent).toEqual([
      {
        to: "staff",
        query: '{team(id:"<core>"){ref:id kind:__typename id __typename}}',
        status: 200,
      },
      {
        to: "rota",
        query: entities("...on Team{shifts}"),
        variables: { representations: [team("<core>")] },
        status: 200,
      },
    ]);
    expect(
      await ask(
        "{ members(limit: 1, sort: { by: name }) { items { unit: team { ref: id shifts } } } }",
      ),
    ).toEqual({
      data: { members: { items: [{ unit: { ref: "<core>", shifts: SHIFTS } }] } },
    });
    expect(sent.map(({ to, status }) => [to, status])).toEqual([
      ["staff", 200],
      ["rota", 200],
    ]);
  });

  // Where its caller gave the key's own name to another field, the library asks
  // for the key under a name it makes up. With the caller's own name for the key,
  // that is the key under two names, neither of them its own.
  it("has the key of a record under a name it makes up, where its caller gave the key's name away", async () => {
    const { ask, sent } = await gateway();

    expect(await ask('{ team(id: "<core>") { id: name ref: id } }')).toEqual({
      data: { team: { id: CORE, ref: "<core>" } },
    });
    expect(sent).toEqual([
      {
        to: "staff",
        query: '{team(id:"<core>"){id:name ref:id __typename __mesh_rss_id:id}}',
        status: 200,
      },
    ]);
  });

  it("writes through a mutation, and answers the record under its caller's names", async () => {
    const { ask, sent, recorded, staff } = await gateway();

    expect(
      await ask(
        'mutation { made: createBadge(input: { code: "B-3", colour: "blue" }) { c: colour } }',
      ),
    ).toEqual({ data: { made: { c: "blue" } } });
    expect(sent).toEqual([
      {
        to: "staff",
        query:
          'mutation{made:createBadge(input:{code:"B-3" colour:"blue"}){c:colour __typename code}}',
        status: 200,
      },
    ]);
    expect(recorded()).toEqual([
      expect.objectContaining({ resource: "badges", operation: "create", status: 201 }),
    ]);
    expect(await (await staff.ask("/badges/B-3")).json()).toMatchObject({
      code: "B-3",
      colour: "blue",
    });
  });
});

// ---- Who is calling ------------------------------------------------------------------------------

describe.each(CALLERS)("a gateway asked by %s", (name, headers, caller) => {
  const due = BY_CALLER[name];
  const of = (entry: unknown): unknown =>
    (entry as Readonly<{ resource: string }>).resource === "badges"
      ? entry
      : { ...(entry as object), caller };

  it("has of each record what its route answers them, and each is on record as theirs", async () => {
    if (due === undefined) throw new Error(`nothing is written down for ${name}`);

    const { ask, sent, recorded, keys, staff } = await gateway([
      { day: "mon", team: "<core>", badge: "B-1", desk: 7, member: "<ada>" },
      { day: "tue", team: NOT_THERE },
    ]);
    const [core, red, seven, ada] = due.data;
    const { data } = await ask(
      "{ rota { team { name } badge { colour } desk { floor } member { name } } }",
      headers,
    );

    // A desk's floor may be null, so a desk that was refused is one with none: the
    // library says nothing of it. That it was refused is on record, below.
    expect(data).toEqual({
      rota: [
        { team: core, badge: red, desk: seven ?? { floor: null }, member: ada },
        { team: null, badge: null, desk: null, member: null },
      ],
    });
    expect(sent.slice(1)).toEqual([
      {
        to: "staff",
        query: entities("...on Team{name}...on Badge{colour}...on Desk{floor}...on Member{name}"),
        variables: {
          representations: [
            team("<core>"),
            team(NOT_THERE),
            badge("B-1"),
            desk(7),
            member("<ada>"),
          ],
        },
        status: 200,
      },
    ]);
    expect(inOrder(recorded())).toEqual(
      inOrder(
        onRecord(due.statuses).map(({ status, ...entry }) => ({
          ...(of(entry) as object),
          status,
        })),
      ),
    );

    const coreKey = keys["<core>"] ?? "";
    const routes = [
      `/teams/${coreKey}`,
      "/badges/B-1",
      "/desks/7",
      `/members/${keys["<ada>"] ?? ""}`,
    ];
    const answers = await Promise.all(
      routes.map(async (route) => (await staff.ask(route, { headers: bearer(headers) })).status),
    );

    expect(answers).toEqual(due.statuses.slice(0, 4));
  });

  it("is told of a refusal in the service's words, where one type was asked for", async () => {
    if (due === undefined) throw new Error(`nothing is written down for ${name}`);

    const { ask } = await gateway([{ day: "mon", team: "<core>" }]);
    const [status = 0] = due.statuses;
    const said = SAID.get(status);

    expect(await ask("{ rota { team { name } } }", headers)).toEqual({
      data: { rota: [{ team: due.data[0] }] },
      ...(said === undefined
        ? {}
        : {
            errors: [
              expect.objectContaining({
                message: said,
                path: ["rota", 0, "team", "name"],
                extensions: { error: status === 401 ? "unauthenticated" : "forbidden" },
              }),
            ],
          }),
    });
  });
});

// ---- What the service refuses a gateway --------------------------------------------------------------

describe("a fetch the service refuses whole", () => {
  const shifts = (many: number): readonly Shift[] =>
    Array.from({ length: many }, (_, at) => ({ day: "mon", team: `t${at}`, badge: `b${at}` }));

  it("is one of more records than there are reads, and nothing is read for it", async () => {
    const full = await gateway(shifts(MAX_CALLS));
    const over = await gateway(shifts(MAX_CALLS + 1));
    const query = "{ rota { badge { colour } } }";
    const empty = (many: number): unknown => ({
      data: { rota: Array.from({ length: many }, () => ({ badge: { colour: null } })) },
    });

    // As many as there are reads: each is asked for, and none of these is there.
    expect(await full.ask(query)).toEqual(empty(MAX_CALLS));
    expect(full.sent.map(({ to, status }) => [to, status])).toEqual([
      ["rota", 200],
      ["staff", 200],
    ]);
    expect(full.recorded()).toHaveLength(MAX_CALLS);

    // One more. The library sends them in one fetch, whatever the service takes, and
    // tells its caller nothing of the refusal where the field may be null: the answer
    // is the one above. What tells the two apart is the service's 422 and its record.
    expect(await over.ask(query)).toEqual(empty(MAX_CALLS + 1));
    expect(over.sent.map(({ to, status }) => [to, status])).toEqual([
      ["rota", 200],
      ["staff", 422],
    ]);
    expect(
      (over.sent[1]?.variables as Readonly<{ representations: readonly unknown[] }>)
        .representations,
    ).toHaveLength(MAX_CALLS + 1);
    expect(over.recorded()).toEqual([{ resource: "badges", operation: "read", status: 422 }]);

    // And where it may not be null, that it was, once for each.
    const { data, errors } = await over.ask("{ rota { team { name } } }");

    expect(data).toEqual({ rota: Array.from({ length: MAX_CALLS + 1 }, () => ({ team: null })) });
    expect(errors).toHaveLength(MAX_CALLS + 1);
    expect(errors?.[0]).toEqual(nothingAt("Team.name", "rota", 0, "team", "name"));
  });

  it("is a list whose records point at more than there are reads, and says so", async () => {
    const { ask, sent } = await gateway();
    const { data, errors } = await ask(
      "{ members(limit: 200) { items { team { name } mentor { name } } } }",
    );

    expect(data).toEqual({ members: null });
    expect(errors?.map(({ message, path }) => [message, path])).toEqual([
      [expect.stringContaining(`Asks for more than ${MAX_CALLS} reads`), ["members"]],
    ]);
    expect(sent.map(({ to, status }) => [to, status])).toEqual([["staff", 422]]);
  });

  // Not what anybody wants, and held so that it is known. Two fields of the gateway's
  // own answer are of one type, and the library asks for the records of both in one
  // selection: so a field each of them gave a name is one field under two. That is
  // what the service has to refuse, and it cannot tell it from this.
  it("is one field of a type under two names in two places of the gateway's answer", async () => {
    const { ask, sent, recorded } = await gateway([{ day: "mon", team: "<core>" }]);
    const { data } = await ask("{ rota { team { title: name } again: team { label: name } } }");

    expect(data).toEqual({ rota: [{ team: null, again: null }] });
    expect(sent.slice(1)).toEqual([
      {
        to: "staff",
        query: entities("...on Team{title:name label:name}"),
        variables: { representations: [team("<core>")] },
        status: 422,
      },
    ]);
    expect(recorded()).toEqual([read("teams", "<core>", 422)]);
    // Under one name it is one field, and answered in both.
    expect(await ask("{ rota { team { title: name } again: team { title: name } } }")).toEqual({
      data: { rota: [{ team: { title: CORE }, again: { title: CORE } }] },
    });
  });

  // Passed on as its caller wrote it. A page's fields keep their names.
  it("is a field of a page under another name, and says so", async () => {
    const { ask, sent } = await gateway();
    const { data, errors } = await ask("{ badges { many: total } }");

    expect(data).toEqual({ badges: null });
    expect(errors?.map(({ message }) => message)).toEqual([
      expect.stringContaining("Gives a field a name it may not have"),
    ]);
    expect(sent).toEqual([{ to: "staff", query: "{badges{many:total}}", status: 422 }]);
  });
});
