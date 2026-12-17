import { describe, expect, it } from "vitest";

import { bookOpenApi } from "../../golden-api/src/generated/books";
import { deviceOpenApi } from "../../golden-api/src/generated/devices";
import { orderOpenApi } from "../../golden-api/src/generated/orders";
import { productOpenApi } from "../../golden-api/src/generated/products";
import { seatOpenApi } from "../../golden-api/src/generated/seats";
import { tagOpenApi } from "../../golden-api/src/generated/tags";
import { oddityOpenApi } from "../typescript/oddities";
import { tokenOpenApi } from "../typescript/tokens";
import { visitOpenApi } from "../typescript/visits";
import { isBuilt, rustService } from "./serving";

// What a Rust service says of its routes, held to what the TypeScript service
// generated from the same schema says of its own.
//
// The TypeScript description is worked out when it is asked for, by the
// validators the routes run. The Rust one was worked out when the module was
// generated and is text in it. So this is the check that the text is what the
// validators would have said: every path, every status, every schema, down to
// the pattern Zod writes for a date.
//
// They differ in one place, by name, at the end.

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
type Part = Readonly<{
  tag: Json;
  paths: Readonly<Record<string, Readonly<Record<string, Json>>>>;
  schemas: Readonly<Record<string, Json>>;
}>;

/** Each resource's TypeScript description, by the path the Rust service mounts it under. */
const TYPESCRIPT: Readonly<Record<string, (mount: string) => unknown>> = {
  orders: orderOpenApi,
  products: productOpenApi,
  books: bookOpenApi,
  devices: deviceOpenApi,
  seats: seatOpenApi,
  tags: tagOpenApi,
  oddities: oddityOpenApi,
  visits: visitOpenApi,
  tokens: tokenOpenApi,
};

/** What a resource the service did not describe is taken to have said: nothing. */
const NOTHING: Part = { tag: null, paths: {}, schemas: {} };

/** As it crosses HTTP: what is `undefined` is not there. */
const asJson = (value: unknown): Part => JSON.parse(JSON.stringify(value)) as Part;

const described = async (): Promise<Readonly<Record<string, Part>>> =>
  (await (await (await rustService())("/described")).json()) as Readonly<Record<string, Part>>;

/** Whether an operation of a part can answer a status. */
const answers = (part: Part, method: string, status: string): boolean =>
  Object.values(part.paths).some((item) => {
    const operation = item[method];

    return (
      typeof operation === "object" &&
      operation !== null &&
      !Array.isArray(operation) &&
      status in ((operation as { responses?: Record<string, Json> }).responses ?? {})
    );
  });

/** An operation without one of the statuses it says it can answer. */
const withoutStatus = (operation: Json, status: string): Json => {
  const { responses, ...rest } = operation as Readonly<{
    responses: Readonly<Record<string, Json>>;
    [key: string]: Json;
  }>;

  return {
    ...rest,
    responses: Object.fromEntries(Object.entries(responses).filter(([held]) => held !== status)),
  };
};

/**
 * What can lose a race: a revise, and a replace or a delete that was held to
 * a version. A create's 409 is another thing, a key that is taken, and both
 * services give it.
 */
const RACED = ["patch", "put", "delete"];

/**
 * A part without the answer a write over a record gives when it lost a race
 * every time it tried: the 409 of a `PATCH`, a `PUT` and a `DELETE`.
 */
const withoutLostRace = (part: Part): Part => ({
  ...part,
  paths: Object.fromEntries(
    Object.entries(part.paths).map(([path, item]) => [
      path,
      Object.fromEntries(
        Object.entries(item).map(([method, operation]) => [
          method,
          RACED.includes(method) ? withoutStatus(operation, "409") : operation,
        ]),
      ),
    ]),
  ),
});

describe.runIf(isBuilt())("the Rust service describes itself as the TypeScript one does", () => {
  it("describes every golden resource, and no other", async () => {
    expect([...Object.keys(await described())].sort()).toEqual([...Object.keys(TYPESCRIPT)].sort());
  });

  it.each(Object.keys(TYPESCRIPT))(
    "%s: the same tag, paths and schemas, but for a lost race",
    async (slug) => {
      const rust = (await described())[slug];
      const typescript = asJson(TYPESCRIPT[slug]?.(`/${slug}`));

      expect(rust).toEqual(withoutLostRace(typescript));
      // And in the same order, which is what a reader of the document sees: a
      // record's properties as its schema lists them, and not by name.
      expect(JSON.stringify(rust)).toBe(JSON.stringify(withoutLostRace(typescript)));
      // Not vacuous: there is something on each side to have compared.
      expect(Object.keys(rust?.paths ?? {}).length).toBeGreaterThan(0);
      expect(Object.keys(rust?.schemas ?? {}).length).toBeGreaterThan(0);
    },
  );

  it("is told where it is mounted, as the TypeScript one is", async () => {
    const at = "/shops/{shop}/products";
    const ask = await rustService({ PRODUCTS_AT: "/shops/{shop}/products" });
    const rust = ((await (await ask("/described")).json()) as Readonly<Record<string, Part>>)[
      "products"
    ];

    expect(rust).toEqual(withoutLostRace(asJson(productOpenApi(at))));
    expect(Object.keys(rust?.paths ?? {})).toEqual(
      expect.arrayContaining([at, `${at}/{productKey}`]),
    );
  });
});

describe.runIf(isBuilt())("where the Rust description differs, by name", () => {
  // A TypeScript repository reads a record, decides, and writes if nothing
  // wrote in between, a few times over, and then gives up: 409. The Rust one
  // holds the record while it decides, so a revise waits its turn and is
  // never told it lost (`agreement.test.ts` sends the revises that show it).
  // A status no route gives is not in the description of the routes.
  //
  // A replace or a delete that names the version it may go over is the same
  // read, decision and write, and loses or waits the same way.
  it("a write that lost a race: a 409 to one, and no such answer from the other", async () => {
    const rust = await described();
    const revised = Object.keys(TYPESCRIPT).filter((slug) =>
      answers(asJson(TYPESCRIPT[slug]?.(`/${slug}`)), "patch", "200"),
    );

    // Most of the golden resources can be revised, so this asks something.
    expect(revised.length).toBeGreaterThan(4);
    expect(
      revised.filter((slug) => !answers(asJson(TYPESCRIPT[slug]?.(`/${slug}`)), "patch", "409")),
    ).toEqual([]);
    expect(revised.filter((slug) => answers(rust[slug] ?? NOTHING, "patch", "409"))).toEqual([]);
    expect(revised.filter((slug) => !answers(rust[slug] ?? NOTHING, "patch", "200"))).toEqual([]);
    // The other two writes over a record, wherever a resource has them.
    expect(
      ["put", "delete"].flatMap((method) =>
        Object.keys(TYPESCRIPT)
          .filter((slug) => answers(asJson(TYPESCRIPT[slug]?.(`/${slug}`)), method, "412"))
          .flatMap((slug) => [
            answers(asJson(TYPESCRIPT[slug]?.(`/${slug}`)), method, "409"),
            answers(rust[slug] ?? NOTHING, method, "409"),
            // What the version did not match is answered by both.
            answers(rust[slug] ?? NOTHING, method, "412"),
          ]),
      ),
    ).toEqual(
      ["put", "delete"].flatMap((method) =>
        Object.keys(TYPESCRIPT)
          .filter((slug) => answers(asJson(TYPESCRIPT[slug]?.(`/${slug}`)), method, "412"))
          .flatMap(() => [true, false, true]),
      ),
    );
  });
});
