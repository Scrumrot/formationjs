// What each golden TypeScript service says of its routes, which is what every
// other language's description is held to, and how the two are compared.
// `description.test.ts` holds the Rust service to it, and the Java example's
// spec holds that one.

import { bookOpenApi } from "../../golden-api/src/generated/books";
import { deviceOpenApi } from "../../golden-api/src/generated/devices";
import { orderOpenApi } from "../../golden-api/src/generated/orders";
import { productOpenApi } from "../../golden-api/src/generated/products";
import { seatOpenApi } from "../../golden-api/src/generated/seats";
import { tagOpenApi } from "../../golden-api/src/generated/tags";
import { oddityOpenApi } from "../typescript/oddities";
import { tokenOpenApi } from "../typescript/tokens";
import { visitOpenApi } from "../typescript/visits";

export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type Part = Readonly<{
  tag: Json;
  paths: Readonly<Record<string, Readonly<Record<string, Json>>>>;
  schemas: Readonly<Record<string, Json>>;
}>;

/** Each resource's TypeScript description, by the path it is mounted under. */
export const TYPESCRIPT: Readonly<Record<string, (mount: string) => unknown>> = {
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
export const NOTHING: Part = { tag: null, paths: {}, schemas: {} };

/** As it crosses HTTP: what is `undefined` is not there. */
export const asJson = (value: unknown): Part => JSON.parse(JSON.stringify(value)) as Part;

/** Whether an operation of a part can answer a status. */
export const answers = (part: Part, method: string, status: string): boolean =>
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
export const withoutLostRace = (part: Part): Part => ({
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
