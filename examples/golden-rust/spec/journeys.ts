// Journeys through a project whose records point at each other, and the
// TypeScript app every other language's is held to on them. Which schemas it is
// made from, and what is claimed by taking them, is said in `linked.test.ts`,
// which takes them on the Rust service. The Java example's spec takes the same.

import type { Audit } from "../../golden-api/linked/src/app";
import { createApp, memoryRepositories } from "../../golden-api/linked/src/app";
import type { Ask } from "./serving";

export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** What one request was answered: the status, the version, the body. */
export type Said = Readonly<{ status: number; etag: string | null; body: Json | undefined }>;

/** One request, and what it was answered. */
export type Step = (
  method: string,
  path: string,
  body?: Json,
  headers?: Readonly<Record<string, string>>,
) => Promise<Said>;

/** A journey, taken by asking: what it says is its transcript. */
export type Journey = (step: Step) => Promise<void>;

// Nowhere: what is put on record is another spec's.
const quiet: Audit = () => undefined;

export const typescript = (): Ask => {
  const app = createApp(memoryRepositories(), undefined, undefined, quiet);

  return async (url, init) => app.request(url, init);
};

/** The transcript of a journey, as one service answered it. */
export const transcript = async (ask: Ask, journey: Journey): Promise<readonly Said[]> => {
  const step = async (
    method: string,
    path: string,
    body?: Json,
    headers: Readonly<Record<string, string>> = {},
  ): Promise<Said> => {
    // Text sent as a file of records goes as the text it is.
    const file = typeof body === "string" && headers["content-type"] === "text/csv";
    const answer = await ask(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: file ? body : JSON.stringify(body) }),
    });
    const text = await answer.text();

    return {
      status: answer.status,
      etag: answer.headers.get("etag"),
      body: text === "" ? undefined : (JSON.parse(text) as Json),
    };
  };
  // The answers are written down as they come: what a journey asks next can
  // depend on them, and the order they came in is the transcript.
  const said: Said[] = [];

  await journey(async (...args) => {
    const one = await step(...args);

    said.push(one);

    return one;
  });

  return said;
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * A transcript with each key a server minted, and each version it gave,
 * replaced by the order it first appeared in. The one the journey made up
 * itself (NOBODY) is no server's and is left as it is.
 */
export const numbered = (said: readonly Said[]): readonly Said[] => {
  const seen = new Map<string, string>();
  const named = (prefix: string, value: string): string =>
    seen.get(value) ?? (seen.set(value, `<${prefix} ${seen.size + 1}>`), seen.get(value) ?? "");
  const text = (value: string): string =>
    value.replace(UUID, (uuid) =>
      uuid.toLowerCase() === NOBODY ? uuid : named("key", uuid.toLowerCase()),
    );
  const json = (value: Json): Json =>
    typeof value === "string"
      ? text(value)
      : Array.isArray(value)
        ? value.map((item: Json) => json(item))
        : value !== null && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value as Readonly<Record<string, Json>>).map(([key, item]) => [
                key,
                json(item),
              ]),
            )
          : value;

  return said.map((one) => ({
    status: one.status,
    etag: one.etag === null ? null : named("version", one.etag),
    body: one.body === undefined ? undefined : json(one.body),
  }));
};

export const NOBODY = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

const keyOf = (said: Said): string =>
  String((said.body as Readonly<Record<string, Json>> | undefined)?.["id"]);

/** A team, a badge and a desk, made first; the team's key. */
export const started = async (step: Step): Promise<string> => {
  const team = keyOf(await step("POST", "/teams", { name: "Night shift" }));

  await step("POST", "/badges", { code: "B-7", colour: "green" });
  await step("POST", "/desks", { number: 12 });

  return team;
};

// The golden API's cases (src/linked.test.ts there), each as what it asks.
export const JOURNEYS: readonly (readonly [name: string, journey: Journey])[] = [
  [
    "writes a record that points at records there are, and asks nothing of a blank one",
    async (step) => {
      const team = await started(step);
      const mentor = keyOf(
        await step("POST", "/members", { name: "Ada", teamId: team, mentorId: null }),
      );

      await step("POST", "/members", {
        name: "Grace",
        teamId: team,
        mentorId: mentor,
        badgeCode: "B-7",
        deskNumber: 12,
      });
      await step("POST", "/members", {
        name: "Lin",
        teamId: team,
        mentorId: null,
        deskNumber: null,
      });
      // Not listed: a list is in the order of the keys, which each server
      // mints its own of.
    },
  ],
  ...(
    [
      ["teamId", { teamId: NOBODY }],
      ["mentorId", { mentorId: NOBODY }],
      ["badgeCode", { badgeCode: "B-8" }],
      ["deskNumber", { deskNumber: 13 }],
    ] as const
  ).map(
    ([field, astray]) =>
      [
        `refuses a create whose ${field} names a record there is not`,
        async (step: Step) => {
          const team = await started(step);

          await step("POST", "/members", { name: "Ada", teamId: team, mentorId: null, ...astray });
          await step("GET", "/members");
        },
      ] as const,
  ),
  [
    "says the first field, in the schema's order, where more than one names nothing",
    async (step) => {
      await started(step);
      await step("POST", "/members", {
        name: "Ada",
        teamId: NOBODY,
        mentorId: NOBODY,
        badgeCode: "B-8",
        deskNumber: 13,
      });
      await step("POST", "/members", {
        name: "Ada",
        teamId: NOBODY.replace("0b0b0b0b", "0c0c0c0c"),
        mentorId: null,
        badgeCode: "B-8",
      });
    },
  ],
  [
    "takes a key in whatever case it was written",
    async (step) => {
      const team = await started(step);

      await step("POST", "/members", { name: "Ada", teamId: team.toUpperCase(), mentorId: null });
    },
  ],
  [
    "refuses a replace and a revise that would point a record at nothing",
    async (step) => {
      const team = await started(step);
      const made = await step("POST", "/members", { name: "Ada", teamId: team, mentorId: null });
      const one = `/members/${keyOf(made)}`;
      const version = { "if-match": made.etag ?? "" };

      await step("PUT", one, { name: "Ada", teamId: NOBODY, mentorId: null });
      await step("PUT", one, { name: "Ada", teamId: NOBODY, mentorId: null }, version);
      await step("PATCH", one, { badgeCode: "B-8" });
      await step("PATCH", one, { deskNumber: 13 }, version);
      await step("PATCH", one, { mentorId: NOBODY });
      await step("GET", one);
      await step("PATCH", one, { badgeCode: "B-7", deskNumber: 12 });
      await step("PUT", one, { name: "Ada", teamId: team, mentorId: null, deskNumber: 12 });
    },
  ],
  ...(
    [
      ["teamId", (team: string) => `/teams/${team}`],
      ["badgeCode", () => "/badges/B-7"],
      ["deskNumber", () => "/desks/12"],
    ] as const
  ).map(
    ([field, at]) =>
      [
        `does not delete a record a member's ${field} points at, and says so`,
        async (step: Step) => {
          const team = await started(step);
          const member = await step("POST", "/members", {
            name: "Ada",
            teamId: team,
            mentorId: null,
            badgeCode: "B-7",
            deskNumber: 12,
          });
          const one = at(team);
          const held = await step("GET", one);

          await step("DELETE", one);
          await step("DELETE", one, undefined, { "if-match": held.etag ?? "" });
          await step("GET", one);
          await step("DELETE", `/members/${keyOf(member)}`);
          await step("DELETE", one);
        },
      ] as const,
  ),
  [
    "lets a record go once what pointed at it points elsewhere, or at nothing",
    async (step) => {
      const team = await started(step);
      const other = keyOf(await step("POST", "/teams", { name: "Day shift" }));
      const member = await step("POST", "/members", {
        name: "Ada",
        teamId: team,
        mentorId: null,
        deskNumber: 12,
      });
      const one = `/members/${keyOf(member)}`;

      await step("PATCH", one, { teamId: other, deskNumber: null });
      await step("DELETE", `/teams/${team}`);
      await step("DELETE", "/desks/12");
      await step("DELETE", `/teams/${other}`);
    },
  ],
  [
    "holds a record to others of its own kind, and not to itself",
    async (step) => {
      const team = await started(step);
      const mentor = keyOf(
        await step("POST", "/members", { name: "Ada", teamId: team, mentorId: null }),
      );
      const member = keyOf(
        await step("POST", "/members", { name: "Grace", teamId: team, mentorId: mentor }),
      );

      await step("DELETE", `/members/${mentor}`);
      await step("PATCH", `/members/${member}`, { mentorId: member });
      await step("DELETE", `/members/${mentor}`);
      await step("DELETE", `/members/${member}`);
      await step("GET", "/members");
    },
  ],
];

/**
 * And the one that sends a file of records, which is asked of a service that
 * takes files. The Java one does not yet.
 */
export const FILE_JOURNEYS: typeof JOURNEYS = [
  [
    "takes in a file of members whose every row points at records there are, and none of one that does not",
    async (step) => {
      const team = await started(step);
      const csv = { "content-type": "text/csv" };
      const header = "name,teamId,mentorId,badgeCode,deskNumber";

      // A team there is not, a badge and a desk there are not, and a mentor
      // there is not: each refused on its row, and nothing stored.
      await step(
        "POST",
        "/members",
        [
          header,
          `Ada,${team},,B-7,12`,
          `Bea,${NOBODY},,,`,
          `Cy,${team},,B-9,13`,
          `Di,${team},${NOBODY},,`,
        ].join("\r\n"),
        csv,
      );
      await step("GET", "/members");
      // The same file with the rows that were refused taken out: all stored.
      await step(
        "POST",
        "/members",
        [header, `Ada,${team},,B-7,12`, `Eve,${team},,,`].join("\r\n"),
        csv,
      );
      // By name: in the order of their keys, two that each server minted at
      // random would come in either order.
      await step("GET", "/members?sort=name");
    },
  ],
];
