import { afterAll, describe, expect, it } from "vitest";

import { inTurn } from "../../golden-rust/spec/graphql-asking";
import { casesOfCallers } from "../../golden-rust/spec/graphql-callers";
import { APART } from "../../golden-rust/spec/graphql-requests";
import type { Both, Service } from "../../golden-rust/spec/graphql-services";
import {
  AUDITOR,
  BOTH,
  filled,
  inLinesTo,
  inTheirPostgres,
  put,
  query,
  servedBy,
} from "../../golden-rust/spec/graphql-services";
import { DATABASE_URL } from "../../golden-rust/spec/serving";
import { memoryRepositories } from "../../golden-rust/typescript/guarded/src/app";
import { createGraphRoutes } from "../typescript/graphql-ruled/routes";
import { PARTS } from "./graphql-parts";
import type { Heard } from "./service";
import { dropSchemas, isBuilt, javaRuled, queried, schemaIn } from "./service";

// GraphQL on Java, asked as somebody: every request of `graphql.test.ts` and
// those about the record, as each kind of caller, held to the TypeScript service
// under the same rules. The cases and the rules are the Rust service's
// (`golden-rust/spec/graphql-callers.ts`): what is compared is the answer, to the
// character, and what each put on record of it, entry for entry.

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

casesOfCallers({
  name: "Java",
  isBuilt: isBuilt(),
  storages,
  dueOf: ({ due }) => due,
  toldOf: (said) => said,
  cacheOfAFailure: null,
});

describe.skipIf(!isBuilt()).each(storages)("GraphQL on Java, where it parts, %s", (_, both) => {
  it("puts on record what it answered, where that is not what TypeScript does, and the same where it is", async () => {
    const services = await both();
    const [ts = [], java = []] = await inTurn(services, async (service) =>
      put(
        service,
        await filled(service.ask),
        APART.map(({ body }) => body),
        AUDITOR,
      ),
    );
    const all = APART.map(({ said }, at) => ({ said, ts: ts[at], java: java[at] }));
    const alike = all.filter(({ said }) => PARTS[said] === undefined);
    const parted = all.filter(({ said }) => PARTS[said] !== undefined);

    expect(alike.length).toBeGreaterThan(10);
    // That the list is not one of requests that put nothing on record.
    expect(alike.flatMap((one) => one.java?.entries ?? []).length).toBeGreaterThan(2);
    expect(alike.map((one) => [one.said, one.java?.said, one.java?.entries])).toEqual(
      alike.map((one) => [one.said, one.ts?.said, one.ts?.entries]),
    );
    expect(
      Object.fromEntries(
        parted.map((one) => [
          one.said,
          { typescript: one.ts?.entries.map(inShort), java: one.java?.entries.map(inShort) },
        ]),
      ),
    ).toEqual(
      Object.fromEntries(Object.entries(PARTS).map(([said, { recorded }]) => [said, recorded])),
    );
  });
});

/** An entry as what was asked of which key, and what that was answered. */
const inShort = (entry: string): string => {
  const { resource, operation, key, caller, status } = JSON.parse(entry) as Readonly<
    Record<string, unknown>
  >;

  return [
    resource,
    operation,
    ...(key === undefined ? [] : [key]),
    ...(caller === undefined ? [] : [(caller as Readonly<{ subject: string }>).subject]),
    status,
  ].join(" ");
};

describe.skipIf(!isBuilt() || DATABASE_URL === undefined)("a failure of the storage's", () => {
  it("is answered with nothing of it, and on record with all the request had come to", async () => {
    const { url } = await schemaIn(DATABASE_URL ?? "");
    const heard = await javaRuled(url);
    const service = onJava(heard);
    const keys = await filled(service.ask);

    await queried(url, (client) => client.query("drop table desks cascade"));

    const [failed, beside] = await put(
      service,
      keys,
      [
        query(
          `{ teams { total } desk(id: 7) { floor } badge(id: "B-1") { code } members { total } }`,
        ),
        query(`{ teams { total } badge(id: "B-1") { code } }`),
      ],
      BOTH,
    );

    expect(failed?.said).toMatchObject({ status: 500, body: `{"error":"internal"}` });
    // What came before it is as it went, and nothing after it was asked for.
    expect(failed?.entries.map(inShort)).toEqual([
      "badges read B-1 500",
      "desks read 7 bo 500",
      "members list bo 500",
      "teams list bo 200",
    ]);
    expect(beside?.said.status).toBe(200);
  });
});
