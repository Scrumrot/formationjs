import { afterAll, describe, expect, it, vi } from "vitest";

import { askedBy, inTurn, JSON_TYPE } from "../../golden-rust/spec/graphql-asking";
import type { Both, Service } from "../../golden-rust/spec/graphql-services";
import {
  bare,
  BOTH,
  inLinesTo,
  inTheirPostgres,
  query,
  servedBy,
} from "../../golden-rust/spec/graphql-services";
import { casesOfWrites } from "../../golden-rust/spec/graphql-writes";
import { DATABASE_URL } from "../../golden-rust/spec/serving";
import { memoryRepositories } from "../../golden-rust/typescript/guarded/src/app";
import { createGraphRoutes } from "../typescript/graphql-ruled/routes";
import type { Heard } from "./service";
import { dropSchemas, isBuilt, javaRuled, queried, schemaIn } from "./service";

// What a mutation does over GraphQL on Java, held to the TypeScript service under
// the same rules. The cases are the Rust service's
// (`golden-rust/spec/graphql-writes.ts`), request for request.

const onJava = ({ ask, port, entries }: Heard): Service => ({
  ask,
  inLines: inLinesTo(port),
  entries: () => entries("/badges/the-last-one"),
});

const inPostgres = (url: string): Both => [
  "in Postgres",
  async () => [
    await inTheirPostgres(url, createGraphRoutes),
    onJava(await javaRuled((await schemaIn(url)).url)),
  ],
];

const storages: readonly Both[] = [
  [
    "in memory",
    async () => [servedBy(memoryRepositories(), createGraphRoutes), onJava(await javaRuled())],
  ],
  ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)]),
];

afterAll(async () => {
  if (DATABASE_URL !== undefined) await dropSchemas(DATABASE_URL);
});

casesOfWrites({
  name: "Java",
  isBuilt: isBuilt(),
  storages,
  // Read as no number at all, and refused by the handler, as the TypeScript one does.
  ofNoNumber: [200, true],
  // Every operation of a document is counted, whichever is run.
  ofANameBeside: [422, false],
});

/** What one request was answered, which badges there are after it, and what went on record of it. */
const badgesAfter = async (service: Service, body: string) => {
  const { said, request } = await askedBy(service.ask, {}, body, { ...JSON_TYPE, ...BOTH });
  const { items } = (await (await service.ask("/badges?limit=200")).json()) as Readonly<{
    items: readonly Readonly<{ code: string }>[];
  }>;

  return {
    status: said.status,
    body: said.body,
    codes: items.map(({ code }) => code).sort(),
    entries: (await service.entries())
      .filter((entry) => entry["request"] === request)
      .map((entry) => bare({}, entry)),
  };
};

const made = async (service: Service, codes: readonly string[]): Promise<void> => {
  await inTurn(codes, async (code) => {
    const answer = await service.ask("/badges", {
      method: "POST",
      headers: { ...JSON_TYPE, ...BOTH },
      body: JSON.stringify({ code }),
    });

    expect([code, answer.status]).toEqual([code, 201]);
  });
};

// Where the two do not write alike. Each is where the Java service writes less.
describe.skipIf(!isBuilt()).each(storages)("a mutation where Java parts, %s", (storage, both) => {
  it("writes no record whose key a number was rounded to, and the TypeScript service does", async () => {
    const codes = ["9007199254740992", "9007199254740993"];
    const document = "mutation ($i: ID!) { deleteBadge(id: $i) }";
    const [ts, java] = await inTurn(await both(), async (service) => {
      await made(service, codes);

      return {
        sent: await badgesAfter(
          service,
          `{"query":${JSON.stringify(document)},"variables":{"i":9007199254740993}}`,
        ),
        // Written in the document it is its digits, to both.
        written: await badgesAfter(
          service,
          query("mutation { deleteBadge(id: 9007199254740993) }"),
        ),
      };
    });

    expect(ts?.sent).toMatchObject({
      status: 200,
      body: `{"data":{"deleteBadge":true}}`,
      codes: ["9007199254740993"],
      entries: [`{"resource":"badges","operation":"remove","key":"9007199254740992","status":204}`],
    });
    expect(java?.sent).toMatchObject({
      status: 422,
      codes,
      entries: [`{"resource":"badges","operation":"remove","status":422}`],
    });
    expect(java?.sent.body).toContain("variables: Do not fit what the query declares them as");
    expect(ts?.written).toMatchObject({ status: 200, codes: [] });
    expect(java?.written).toMatchObject({
      status: 200,
      codes: ["9007199254740992"],
      entries: ts?.written.entries,
    });
  });

  it("writes no record whose key inside an input a number was rounded to", async () => {
    const document = "mutation ($b: BadgeInput!) { createBadge(input: $b) { code } }";
    const [, java] = await inTurn(await both(), (service) =>
      badgesAfter(
        service,
        `{"query":${JSON.stringify(document)},"variables":{"b":{"code":9007199254740993}}}`,
      ),
    );

    expect(java).toMatchObject({
      status: 422,
      codes: [],
      entries: [`{"resource":"badges","operation":"create","status":422}`],
    });
    expect(java?.body).toContain("variables: Do not fit what the query declares them as");
  });

  it("writes no record by a key with half a character in it", async () => {
    const document = "mutation ($i: ID!) { deleteBadge(id: $i) }";
    const [ts, java] = await inTurn(await both(), async (service) => {
      await made(service, ["half\ufffd", "half?"]);

      return badgesAfter(
        service,
        `{"query":${JSON.stringify(document)},"variables":{"i":"half\\ud83d"}}`,
      );
    });

    expect(java).toEqual({
      status: 200,
      body: `{"data":{"deleteBadge":null}}`,
      codes: ["half?", "half\ufffd"],
      entries: [`{"resource":"badges","operation":"remove","key":"half\\ud83d","status":404}`],
    });
    // The driver writes a whole character where the half was, which is another's key.
    expect(ts?.codes).toEqual(storage === "in memory" ? java?.codes : ["half?"]);
    if (storage === "in memory") expect(java).toEqual(ts);
  });

  it("takes in all the writes of a request what one body may be, and the TypeScript service in each", async () => {
    const document = `mutation ($c: String) { a: createBadge(input: { code: "one", colour: $c }) { code } b: createBadge(input: { code: "two", colour: $c }) { code } c: createBadge(input: { code: "three" }) { code } }`;
    const [ts, java] = await inTurn(await both(), (service) =>
      badgesAfter(service, query(document, { c: "x".repeat(60_000) })),
    );

    expect(ts).toMatchObject({ status: 200, codes: ["one", "three", "two"] });
    expect(java).toMatchObject({
      status: 200,
      codes: ["one", "three"],
      entries: [
        `{"resource":"badges","operation":"create","key":"one","status":201}`,
        `{"resource":"badges","operation":"create","status":413}`,
        `{"resource":"badges","operation":"create","key":"three","status":201}`,
      ],
    });
    expect(java?.body).toContain("Not written: what was sent is more than this takes.");
  });
});

describe.skipIf(!isBuilt() || DATABASE_URL === undefined)("a write that fails", () => {
  it("leaves what was written before it, and nothing is written after it, as in TypeScript", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const { url } = await schemaIn(DATABASE_URL ?? "");
    const java = onJava(await javaRuled(url));
    const held = memoryRepositories();
    const ts = servedBy(
      {
        ...held,
        desks: {
          ...held.desks,
          revise: () => Promise.reject(new Error("password=hunter2")),
        },
      },
      createGraphRoutes,
    );
    const document = query(
      `mutation { a: createBadge(input: { code: "before" }) { code } b: reviseDesk(id: 7, input: { floor: 1 }) { floor } c: createBadge(input: { code: "after" }) { code } deleteBadge(id: "before") }`,
    );

    await queried(url, (client) => client.query("drop table desks cascade"));

    const [theirs, ours] = await inTurn([ts, java], (service) => badgesAfter(service, document));

    vi.restoreAllMocks();
    expect(ours).toEqual({
      status: 500,
      body: `{"error":"internal"}`,
      codes: ["before"],
      entries: [
        `{"resource":"badges","operation":"create","key":"before","status":201}`,
        expect.stringMatching(
          /^{"resource":"desks","operation":"revise","key":"7",.*"status":500}$/,
        ),
        `{"resource":"badges","operation":"create","status":500}`,
        `{"resource":"badges","operation":"remove","key":"before","status":500}`,
      ],
    });
    // The words of the TypeScript one's failure are its app module's, which is not asked here.
    expect({ ...theirs, body: ours?.body }).toEqual(ours);
  });
});
