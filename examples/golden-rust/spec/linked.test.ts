import { afterAll, describe, expect, it } from "vitest";

import {
  FILE_JOURNEYS,
  JOURNEYS,
  NOBODY,
  numbered,
  started,
  transcript,
  typescript,
} from "./journeys";
import type { Storage } from "./serving";
import { DATABASE_URL, dropSchemas, inMemoryWith, inPostgres, isBuilt } from "./serving";

// A project whose records point at each other, generated twice from one set of
// schemas: once as a TypeScript app (examples/golden-api/linked) and once as a
// Rust one (linked/ here, served by this crate when told `GOLDEN_APP=linked`).
// A member holds the key of a team, of another member, of a badge and of a
// desk, which are the three kinds of key there are and a record of its own
// kind.
//
// The claim the golden API's own spec makes of the TypeScript app
// (src/linked.test.ts there) is made here of the Rust one by holding it to
// the TypeScript one's answers: each journey below is taken on both, and the
// two transcripts are compared to the letter, with what each server made up
// for itself (a key it minted, a version) numbered in the order it first
// appeared. A write that names a record there is not is refused, and the
// answer says which field. A record that another points at is not deleted,
// and the answer says what points at it.
//
// The Rust side is asked twice: with its repositories in memory, wired to
// each other by its app module, and in Postgres, where the foreign keys of
// its migration keep the pointers and the repository says which key refused.
// The TypeScript side stays in memory: its own spec holds its two to each
// other.

// Told to serve the linked project in place of the golden resources.
const LINKED = { GOLDEN_APP: "linked" };

const STORAGES: readonly Storage[] = [
  inMemoryWith(LINKED),
  ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL, LINKED)]),
];

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

describe.skipIf(!isBuilt()).each(STORAGES)("records that point at each other, $name", (storage) => {
  it.each([...FILE_JOURNEYS, ...JOURNEYS])(
    "%s, as the TypeScript app does",
    async (_name, journey) => {
      const expected = numbered(await transcript(typescript(), journey));
      const actual = numbered(await transcript(await storage.service(), journey));

      expect(actual).toEqual(expected);
    },
  );

  it("says, in each refusal, the field and what it points at, in the TypeScript handlers' words", async () => {
    // Both could agree and both be wrong: this is what the golden API's own
    // spec holds its side to, asked here of the Rust side directly.
    const said = await transcript(await storage.service(), async (step) => {
      const team = await started(step);

      await step("POST", "/members", { name: "Ada", teamId: NOBODY, mentorId: null });
      await step("POST", "/members", { name: "Ada", teamId: team, mentorId: null, deskNumber: 12 });
      await step("DELETE", "/desks/12");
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
    ]);
  });
});
