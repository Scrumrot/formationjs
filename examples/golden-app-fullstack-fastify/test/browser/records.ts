import { expect } from "@playwright/test";

import type { Service } from "./asking";
import { NAMED } from "./asking";
import type { Body } from "./form";
import { inTurn } from "./form";
import type { ResourceExample } from "./published";
import * as published from "./published";
import { examples, linked, listable } from "./published";

// What is in the service before a test opens a page: nothing, and then the
// records its own has to point at. Asked of the service and not of the app,
// since it is not what is being tested, and as somebody it knows where it asks.

const everyExample: readonly ResourceExample[] = [...examples, ...linked];

/** The other values an example gives of each field no two records may share ("x-formation-unique"), by the field. */
const spareOf = (example: ResourceExample): Readonly<Record<string, readonly unknown[]>> =>
  (example.bodies as Readonly<{ spare?: Readonly<Record<string, readonly unknown[]>> }>).spare ??
  {};

/**
 * Whether an example can be made only once beside itself: it holds its own key, or
 * its resource has a unique constraint. Another is made with values of its own
 * (`nth`, in `ready`). The published module has a `uniques` only where a schema
 * states one, so it is asked whether it does.
 */
export const madeOnce = (example: ResourceExample): boolean =>
  example.key in (example.bodies.create as Body) ||
  (
    (published as Readonly<{ uniques?: readonly Readonly<{ resource: string }>[] }>).uniques ?? []
  ).some(({ resource }) => resource === example.resource);

/** What sets the nth record of an example apart from the ones before it. The first is as the example is. */
const setApart = (example: ResourceExample, nth: number): Body =>
  nth === 0
    ? {}
    : Object.fromEntries(
        Object.entries(spareOf(example)).flatMap(([field, spare]) =>
          field in (example.bodies.create as Body) && field !== example.key && nth <= spare.length
            ? [[field, spare[nth - 1]]]
            : [],
        ),
      );

/** How many of an example can be made beside one another by its own values. */
const countOf = (example: ResourceExample): number =>
  1 + Math.max(0, ...Object.values(spareOf(example)).map(({ length }) => length));

/**
 * Removes every record that can be removed, so that a test starts from an
 * empty list whatever the last one left. One that is pointed at is refused
 * until what points at it has gone, so it is gone round once for each resource.
 */
export const emptied = async ({ ask }: Service): Promise<void> => {
  const removable = everyExample.filter(
    ({ resource, operations }) => listable.includes(resource) && operations.includes("delete"),
  );

  await inTurn(
    removable.map((_, round) => round),
    () =>
      inTurn(removable, async ({ resource, key }) => {
        const listed = await ask("GET", `${resource}?limit=200`);

        expect(listed.status, `the list of ${resource}, to empty it`).toBe(200);

        await inTurn((listed.body as Readonly<{ items: readonly Body[] }>).items, async (item) => {
          await ask("DELETE", `${resource}/${encodeURIComponent(String(item[key]))}`);
        });
      }),
  );
};

/**
 * A body with whoever sends it in the place of the name an example has where
 * it says whose a record is. Left as it was, what they make would be somebody
 * else's, and not theirs to change.
 */
const theirs = (body: Body, name: string): Body =>
  Object.fromEntries(
    Object.entries(body).map(([field, value]) => [
      field,
      Array.isArray(value)
        ? value.map((one: unknown): unknown => (one === NAMED ? name : one))
        : value,
    ]),
  );

/**
 * An example made ready to type in: a record of each resource it points at is
 * made, and those records' own before them, and their keys are put in both
 * bodies. One that points at nothing is as it was.
 *
 * `making` is what this is being made for. Two that each need the other first
 * have no first record, and that is said instead of gone round. `nth` is which of
 * several records of the example this is, for a case that makes more than one: no
 * two may share a value the schema says is unique.
 */
export const ready = async (
  service: Service,
  example: ResourceExample,
  making: readonly string[] = [],
  nth = 0,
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
        `${example.resource} needs a record of ${need.of}, and the service publishes no example of one`,
      );
    }

    const { create } = await ready(service, other, [...making, example.resource]);
    // One that points nowhere new and is there already is made with other values.
    const made = await Array.from({ length: countOf(other) }, (_, at) => at).reduce<
      Promise<Awaited<ReturnType<Service["ask"]>>>
    >(
      async (previous, at) => {
        const answer = await previous;

        return answer.status === 422 && countOf(other) > 1
          ? service.ask("POST", need.of, { ...create, ...setApart(other, at + 1) })
          : answer;
      },
      service.ask("POST", need.of, create),
    );

    // One whose key is in its example is there already where two fields point
    // at it, and is the one both mean.
    if (made.status === 409 && other.key in create) {
      return { ...held, [need.field]: create[other.key] };
    }

    expect(made.status, `a record of ${need.of}, to point at`).toBe(201);

    return { ...held, [need.field]: made.body[other.key] };
  }, Promise.resolve({}));

  return {
    create: {
      ...theirs(example.bodies.create as Body, service.name),
      ...setApart(example, nth),
      ...keys,
    },
    replace: { ...theirs(example.bodies.replace as Body, service.name), ...keys },
  };
};

/** One record of an example, made. Answers with its key, or with the one its example is made under where it is there already. */
export const made = async (service: Service, example: ResourceExample): Promise<string> => {
  const { create } = await ready(service, example);
  const { status, body } = await service.ask("POST", example.resource, create);

  if (status === 409 && example.key in create) return String(create[example.key]);

  expect(status, `a record of ${example.resource}`).toBe(201);

  return String(body[example.key]);
};
