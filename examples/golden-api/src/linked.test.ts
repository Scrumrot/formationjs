import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { createApp, memoryRepositories, openApi, postgresRepositories } from "../linked/src/app";
import type { Audit, Repositories } from "../linked/src/app";
import { createMemberClient } from "../linked/src/members";
import { createTeamClient } from "../linked/src/teams";

// A project whose records point at each other (linked/, made by `formation
// sync`): a member holds the key of a team, of another member, of a badge and
// of a desk, which are the three kinds of key there are and a record of its
// own kind.
//
// One claim is under test, twice. A write that names a record there is not is
// refused and says which field, and a record that another points at is not
// deleted and is told what points at it. In Postgres a foreign key keeps both
// and the repository says what the key refused. In memory there is no key, so
// each repository asks the next, wired by the app's own `memoryRepositories`.
// Every case runs on both, because an app's tests run on the second and its
// users on the first: where the two answered differently, a test would pass on
// a write production refuses.

type Sent = Readonly<{ status: number; body: unknown; etag: string | null }>;
type Ask = (
  method: string,
  path: string,
  body?: unknown,
  headers?: Readonly<Record<string, string>>,
) => Promise<Sent>;

type Backend = Readonly<{ name: string; repositories: () => Promise<Repositories> }>;

// Nowhere: what is put on record is another spec's.
const quiet: Audit = () => undefined;

const asking = (repositories: Repositories): Ask => {
  const app = createApp(repositories, undefined, undefined, quiet);

  return async (method, path, body, headers = {}) => {
    const answer = await app.request(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await answer.text();

    return {
      status: answer.status,
      body: text === "" ? undefined : (JSON.parse(text) as unknown),
      etag: answer.headers.get("etag"),
    };
  };
};

const database = new PGlite();

const memory: Backend = {
  name: "in memory",
  repositories: async () => memoryRepositories(),
};

const postgres: Backend = {
  name: "in Postgres",
  repositories: async () => {
    // Every table at once: one that is pointed at cannot be emptied alone.
    await database.exec(`truncate "members", "teams", "badges", "desks" restart identity`);

    return postgresRepositories(database);
  },
};

beforeAll(async () => {
  // The project's own migration, as `formation sync` wrote it: the foreign
  // keys under test are the ones a deployment would have.
  await database.exec(
    await readFile(new URL("../linked/migrations/0001_create_tables.sql", import.meta.url), "utf8"),
  );
});

const keyOf = (sent: Sent): string => String((sent.body as Readonly<{ id: unknown }>).id);

const NOBODY = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

const invalid = (path: string, noun: string): Sent => ({
  status: 422,
  body: { error: "invalid", issues: [{ path, message: `There is no ${noun} with this key` }] },
  etag: null,
});

const referenced = (field: string): Sent => ({
  status: 409,
  body: { error: "referenced", by: { resource: "Member", field } },
  etag: null,
});

describe.each([memory, postgres])("records that point at each other, $name", (backend) => {
  /** A team, a badge and a desk, and a way to ask. */
  const started = async () => {
    const ask = asking(await backend.repositories());
    const team = keyOf(await ask("POST", "/teams", { name: "Night shift" }));

    await ask("POST", "/badges", { code: "B-7", colour: "green" });
    await ask("POST", "/desks", { number: 12 });

    return { ask, team };
  };

  it("writes a record that points at records there are", async () => {
    const { ask, team } = await started();
    const mentor = await ask("POST", "/members", { name: "Ada", teamId: team, mentorId: null });
    const member = await ask("POST", "/members", {
      name: "Grace",
      teamId: team,
      mentorId: keyOf(mentor),
      badgeCode: "B-7",
      deskNumber: 12,
    });

    expect(mentor.status).toBe(201);
    expect(member).toMatchObject({
      status: 201,
      body: {
        name: "Grace",
        teamId: team,
        mentorId: keyOf(mentor),
        badgeCode: "B-7",
        deskNumber: 12,
      },
    });
  });

  it("does not ask about a field that is blank", async () => {
    const { ask, team } = await started();

    expect(
      await ask("POST", "/members", {
        name: "Ada",
        teamId: team,
        mentorId: null,
        deskNumber: null,
      }),
    ).toMatchObject({ status: 201, body: { name: "Ada", teamId: team, mentorId: null } });
  });

  it.each([
    ["teamId", "team", { teamId: NOBODY }],
    ["mentorId", "member", { mentorId: NOBODY }],
    ["badgeCode", "badge", { badgeCode: "B-8" }],
    ["deskNumber", "desk", { deskNumber: 13 }],
  ])("refuses a create whose %s names a record there is not", async (field, noun, astray) => {
    const { ask, team } = await started();

    expect(
      await ask("POST", "/members", { name: "Ada", teamId: team, mentorId: null, ...astray }),
    ).toEqual(invalid(field, noun));
    // And nothing was written.
    expect((await ask("GET", "/members")).body).toEqual({ items: [], total: 0 });
  });

  it("says the first field, in the schema's order, where more than one names nothing", async () => {
    const { ask } = await started();

    expect(
      await ask("POST", "/members", {
        name: "Ada",
        teamId: NOBODY,
        mentorId: NOBODY,
        badgeCode: "B-8",
      }),
    ).toEqual(invalid("teamId", "team"));
  });

  it("takes a key in whatever case it was written, as a database does", async () => {
    const { ask, team } = await started();

    expect(
      await ask("POST", "/members", { name: "Ada", teamId: team.toUpperCase(), mentorId: null }),
    ).toMatchObject({ status: 201, body: { teamId: team } });
  });

  it("refuses a replace and a revise that would point a record at nothing", async () => {
    const { ask, team } = await started();
    const made = await ask("POST", "/members", { name: "Ada", teamId: team, mentorId: null });
    const one = `/members/${keyOf(made)}`;
    const version = { "if-match": made.etag ?? "" };

    expect(await ask("PUT", one, { name: "Ada", teamId: NOBODY, mentorId: null })).toEqual(
      invalid("teamId", "team"),
    );
    // Held to the version it was read at, a replace is a revise: asked both ways.
    expect(await ask("PUT", one, { name: "Ada", teamId: NOBODY, mentorId: null }, version)).toEqual(
      invalid("teamId", "team"),
    );
    expect(await ask("PATCH", one, { badgeCode: "B-8" })).toEqual(invalid("badgeCode", "badge"));
    expect(await ask("PATCH", one, { deskNumber: 13 }, version)).toEqual(
      invalid("deskNumber", "desk"),
    );
    // The record is as it was made, and so is its version.
    expect(await ask("GET", one)).toEqual({ status: 200, body: made.body, etag: made.etag });
    // And one that points it at a record there is goes through.
    expect(await ask("PATCH", one, { badgeCode: "B-7", deskNumber: 12 })).toMatchObject({
      status: 200,
      body: { badgeCode: "B-7", deskNumber: 12 },
    });
  });

  it.each([
    ["teamId", (team: string) => `/teams/${team}`],
    ["badgeCode", () => "/badges/B-7"],
    ["deskNumber", () => "/desks/12"],
  ])("does not delete a record a member's %s points at, and says so", async (field, at) => {
    const { ask, team } = await started();
    const member = await ask("POST", "/members", {
      name: "Ada",
      teamId: team,
      mentorId: null,
      badgeCode: "B-7",
      deskNumber: 12,
    });
    const one = at(team);
    const held = await ask("GET", one);

    expect(await ask("DELETE", one)).toEqual(referenced(field));
    // Held to the version it is, the same: the delete was this request's to
    // make, and the record is still pointed at.
    expect(await ask("DELETE", one, undefined, { "if-match": held.etag ?? "" })).toEqual(
      referenced(field),
    );
    expect(await ask("GET", one)).toEqual(held);

    // Once nothing points at it, it goes.
    expect((await ask("DELETE", `/members/${keyOf(member)}`)).status).toBe(204);
    expect((await ask("DELETE", one)).status).toBe(204);
  });

  it("lets a record go once what pointed at it points elsewhere, or at nothing", async () => {
    const { ask, team } = await started();
    const other = keyOf(await ask("POST", "/teams", { name: "Day shift" }));
    const member = await ask("POST", "/members", {
      name: "Ada",
      teamId: team,
      mentorId: null,
      deskNumber: 12,
    });
    const one = `/members/${keyOf(member)}`;

    expect((await ask("PATCH", one, { teamId: other, deskNumber: null })).status).toBe(200);
    expect((await ask("DELETE", `/teams/${team}`)).status).toBe(204);
    expect((await ask("DELETE", "/desks/12")).status).toBe(204);
    expect(await ask("DELETE", `/teams/${other}`)).toEqual(referenced("teamId"));
  });

  it("holds a record to others of its own kind, and not to itself", async () => {
    const { ask, team } = await started();
    const mentor = keyOf(
      await ask("POST", "/members", { name: "Ada", teamId: team, mentorId: null }),
    );
    const member = keyOf(
      await ask("POST", "/members", { name: "Grace", teamId: team, mentorId: mentor }),
    );

    expect(await ask("DELETE", `/members/${mentor}`)).toEqual(referenced("mentorId"));

    // Her own mentor: a record that only itself points at is deleted.
    expect((await ask("PATCH", `/members/${member}`, { mentorId: member })).status).toBe(200);
    expect((await ask("DELETE", `/members/${mentor}`)).status).toBe(204);
    expect((await ask("DELETE", `/members/${member}`)).status).toBe(204);
    expect((await ask("GET", "/members")).body).toEqual({ items: [], total: 0 });
  });
});

describe.each([memory, postgres])("the client of records that point, $name", (backend) => {
  const clients = async () => {
    const app = createApp(await backend.repositories(), undefined, undefined, quiet);
    // The app's own request handler in place of the network.
    const fetch = async (url: string, init?: RequestInit): Promise<Response> =>
      app.request(url, init);

    return {
      teams: createTeamClient({ url: "/teams", fetch }),
      members: createMemberClient({ url: "/members", fetch }),
    };
  };

  it("is told which field of what it sent names a record there is not", async () => {
    const { members } = await clients();

    expect(await members.create({ name: "Ada", teamId: NOBODY, mentorId: null })).toEqual({
      kind: "invalid",
      issues: [{ path: "teamId", message: "There is no team with this key" }],
    });
  });

  it("is told what points at a record that was not removed, apart from a record that was written to", async () => {
    const { teams, members } = await clients();
    const team = await teams.create({ name: "Night shift" });
    const id = team.kind === "created" ? team.record.id : "";

    await members.create({ name: "Ada", teamId: id, mentorId: null });

    expect(await teams.remove(id)).toEqual({
      kind: "referenced",
      by: { resource: "Member", field: "teamId" },
    });
    expect(await teams.read(id)).toMatchObject({ kind: "found" });
  });

  it("takes a 409 that says nothing of what points as a record that was written to", async () => {
    // What something in front of the routes might answer with: the status,
    // and a body that is not theirs.
    const teams = createTeamClient({
      url: "/teams",
      fetch: async () => new Response("<h1>Conflict</h1>", { status: 409 }),
    });

    expect(await teams.remove(NOBODY)).toEqual({ kind: "conflict" });
  });
});

describe("the description of records that point", () => {
  it("says a delete can be refused for what points at the record, and with what", () => {
    const document = openApi({ title: "Linked", version: "1.0.0" }) as Readonly<{
      paths: Readonly<Record<string, Readonly<Record<string, Readonly<{ responses: unknown }>>>>>;
    }>;
    const responses = (path: string): Readonly<Record<string, unknown>> =>
      document.paths[path]?.["delete"]?.responses as Readonly<Record<string, unknown>>;
    const referenced = {
      type: "object",
      properties: {
        error: { const: "referenced" },
        by: {
          oneOf: [
            {
              type: "object",
              properties: { resource: { const: "Member" }, field: { const: "teamId" } },
              required: ["resource", "field"],
            },
          ],
        },
      },
      required: ["error", "by"],
    };

    expect(responses("/teams/{teamKey}")["409"]).toEqual({
      description:
        "The team was not deleted. Either another record still points at it (`referenced`, with what points), or it was written to each time this was about to delete it (`conflict`), and the request can be sent again.",
      content: {
        "application/json": {
          schema: {
            oneOf: [
              referenced,
              { type: "object", properties: { error: { const: "conflict" } }, required: ["error"] },
            ],
          },
        },
      },
    });
    // A member is pointed at too, by other members.
    expect(JSON.stringify(responses("/members/{memberKey}")["409"])).toContain('"mentorId"');
  });
});
