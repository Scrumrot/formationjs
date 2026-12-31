import { afterAll, describe, expect, it } from "vitest";

import {
  JOURNEYS,
  NOBODY,
  numbered,
  started,
  transcript,
  typescript,
} from "../../golden-rust/spec/journeys";
import { DATABASE_URL } from "../../golden-rust/spec/serving";
import { dropSchemas, inMemory, inPostgres } from "./service";

// The records that point at each other, asked what the Rust example is asked
// (`examples/golden-rust/spec/journeys.ts` says what each journey is for) and
// held to the TypeScript app's answers. All but the journey of a file of
// records, which this target does not take yet.
//
// In memory the pointers are looked up in the one memory the repositories
// share. In Postgres they are kept by the foreign keys of the migration, and
// the repository reads off which of them refused.

const STORAGES = [inMemory, ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)])];

afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

describe.each(STORAGES)("records that point at each other, $name", (storage) => {
  it.each(JOURNEYS)("%s, as the TypeScript app does", async (_name, journey) => {
    const expected = numbered(await transcript(typescript(), journey));
    const actual = numbered(await transcript(await storage.service(), journey));

    expect(expected.length).toBeGreaterThan(0);
    expect(actual).toEqual(expected);
  });

  it("says, in each refusal, the field and what it points at", async () => {
    // Both could agree and both be wrong: asked of the Java side directly.
    const said = await transcript(await storage.service(), async (step) => {
      const team = await started(step);

      await step("POST", "/members", { name: "Ada", teamId: NOBODY, mentorId: null });
      await step("POST", "/members", { name: "Ada", teamId: team, mentorId: null, deskNumber: 12 });
      await step("DELETE", "/desks/12");
      await step("GET", "/desks/12");
    });

    expect(said.slice(3).map(({ status, body }) => ({ status, body }))).toEqual([
      {
        status: 422,
        body: {
          error: "invalid",
          issues: [{ path: "teamId", message: "There is no team with this key" }],
        },
      },
      { status: 201, body: expect.objectContaining({ deskNumber: 12 }) as unknown },
      {
        status: 409,
        body: { error: "referenced", by: { resource: "Member", field: "deskNumber" } },
      },
      { status: 200, body: { number: 12 } },
    ]);
  });

  it("lists the records that point at one, by the field that does, in every spelling of its key", async () => {
    const listed = await Promise.all(
      [typescript(), await storage.service()].map(async (ask) =>
        numbered(
          await transcript(ask, async (step) => {
            const team = await started(step);

            await step("POST", "/members", {
              name: "Ada",
              teamId: team,
              mentorId: null,
              badgeCode: "B-7",
            });
            await step("POST", "/members", { name: "Bea", teamId: team, mentorId: null });
            await step("GET", `/members?teamId=${team}&sort=name`);
            await step("GET", `/members?teamId=${team.toUpperCase()}&sort=-name`);
            await step("GET", "/members?badgeCode=B-7");
            await step("GET", "/members?badgeCode=b-7");
            await step("GET", "/members?deskNumber=12");
            await step("GET", `/members?teamId=${NOBODY}`);
            await step("GET", "/members?teamId=nobody");
          }),
        ),
      ),
    );

    expect(listed[1]).toEqual(listed[0]);
    expect(
      listed[1]?.slice(5).map(({ body }) => (body as { total?: number } | undefined)?.total),
    ).toEqual([2, 2, 1, 0, 0, 0, undefined]);
  });

  // Whoever reads the record first, one of the two has to lose: a team that is
  // gone with a member that points at it is what a foreign key is there to stop.
  // Which of them loses is up to the machine. So the two take turns to be sent
  // first, by more in some rounds than in others: they meet in some, and each
  // wins in some. A run where one always won would have asked half of this.
  it("never leaves a record that points at nothing, however a write and a delete meet", async () => {
    const ask = await storage.service();
    const outcomes = await Array.from({ length: 40 }).reduce<Promise<readonly string[]>>(
      async (before, _, round) => {
        const done = await before;
        const [team] = await transcript(ask, async (step) => {
          await step("POST", "/teams", { name: "Night shift" });
        });
        const id = (team?.body as { id: string }).id;
        const make = () =>
          ask("/members", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Ada", teamId: id, mentorId: null }),
          });
        const drop = () => ask(`/teams/${id}`, { method: "DELETE" });
        // From none to nine milliseconds, each for both orders.
        const late = () => new Promise((resolve) => setTimeout(resolve, (round >> 1) % 10));
        const both =
          round % 2 === 0
            ? await Promise.all([make(), late().then(drop)])
            : await Promise.all([late().then(make), drop()]);
        // What is stored after it, and not only what each was told.
        const left = await ask(`/teams/${id}`);
        const listed = await ask(`/members?teamId=${id}`);
        const { total } = (await listed.json()) as { total: number };

        return [
          ...done,
          `${both.map(({ status }) => status).join(" ")}, then ${left.status} with ${total}`,
        ];
      },
      Promise.resolve([]),
    );

    expect(outcomes).toHaveLength(40);
    expect([...new Set(outcomes)].sort()).toEqual([
      "201 409, then 200 with 1",
      "422 204, then 404 with 0",
    ]);
  });
});
