import type { APIRequestContext } from "@playwright/test";
import { expect } from "@playwright/test";

import type { ResourceExample } from "../../src/app";
import { examples, linked, listable } from "../../src/app";
import { SERVICE } from "./addresses";
import type { Body } from "./form";
import { inTurn } from "./form";

// What is in the service before a test opens a page: nothing, and then the
// records its own has to point at. Asked of the service and not of the app,
// since it is not what is being tested.

const everyExample: readonly ResourceExample[] = [...examples, ...linked];

/**
 * Removes every record that can be removed, so that a test starts from an
 * empty list whatever the last one left. One that is pointed at is refused
 * until what points at it has gone, so it is gone round once for each resource.
 */
export const emptied = async (request: APIRequestContext): Promise<void> => {
  const removable = everyExample.filter(
    ({ resource, operations }) => listable.includes(resource) && operations.includes("delete"),
  );

  await inTurn(
    removable.map((_, round) => round),
    () =>
      inTurn(removable, async ({ resource, key }) => {
        const listed = await request.get(`${SERVICE.url}/${resource}?limit=200`);
        const { items } = (await listed.json()) as Readonly<{ items: readonly Body[] }>;

        await inTurn(items, async (item) => {
          await request.delete(
            `${SERVICE.url}/${resource}/${encodeURIComponent(String(item[key]))}`,
          );
        });
      }),
  );
};

/**
 * An example made ready to type in: a record of each resource it points at is
 * made, and those records' own before them, and their keys are put in both
 * bodies. One that points at nothing is as it was.
 *
 * `making` is what this is being made for. Two that each need the other first
 * have no first record, and that is said instead of gone round.
 */
export const ready = async (
  request: APIRequestContext,
  example: ResourceExample,
  making: readonly string[] = [],
): Promise<Readonly<{ create: Body; replace: Body }>> => {
  if (making.includes(example.resource)) {
    throw new Error(`${[...making, example.resource].join(" needs ")}: none of them can be first`);
  }

  const needs = linked.find(({ resource }) => resource === example.resource)?.needs ?? [];
  const keys = await needs.reduce<Promise<Body>>(async (before, need) => {
    const held = await before;
    const other = everyExample.find(({ resource }) => resource === need.of);

    if (other === undefined) {
      throw new Error(
        `${example.resource} needs a record of ${need.of}, and src/app.ts publishes no example of one`,
      );
    }

    const { create } = await ready(request, other, [...making, example.resource]);
    const made = await request.post(`${SERVICE.url}/${need.of}`, { data: create });

    // One whose key is in its example is there already where two fields point
    // at it, and is the one both mean.
    if (made.status() === 409 && other.key in create) {
      return { ...held, [need.field]: create[other.key] };
    }

    expect(made.status(), `a record of ${need.of}, to point at`).toBe(201);

    return { ...held, [need.field]: ((await made.json()) as Body)[other.key] };
  }, Promise.resolve({}));

  return {
    create: { ...(example.bodies.create as Body), ...keys },
    replace: { ...(example.bodies.replace as Body), ...keys },
  };
};
