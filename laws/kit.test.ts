import { flattenFields } from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { filterFields, resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { CASES, between, casesOf, holds, listOf, oneOf } from "./kit.js";
import { made } from "./made.js";
import { anySchema, propertyNames } from "./schemas.js";

/**
 * The laws are only worth what they are held against. A law passes as easily
 * over sixty schemas with one text field each as over sixty that would find
 * it out, and nothing in its own result says which it met. So what the
 * generators make is itself checked: that it is the same every run, and that
 * it has in it the things the laws are there to be tried on.
 */

describe("what the laws are held against", () => {
  it("is the same every run: a seed is a value, on any machine", () => {
    expect(casesOf(anySchema)).toEqual(casesOf(anySchema));
    expect(JSON.stringify(casesOf(anySchema, 3))).toBe(JSON.stringify(casesOf(anySchema, 3)));
  });

  it("starts small and grows, so the first case a law fails for is a small one", () => {
    const sizes = casesOf(anySchema).map((made) => JSON.stringify(made.value).length);
    const half = Math.floor(sizes.length / 2);
    const mean = (values: readonly number[]): number =>
      values.reduce((sum, value) => sum + value, 0) / values.length;

    expect(casesOf(anySchema).map((made) => made.size)).toEqual(
      [...casesOf(anySchema).map((made) => made.size)].sort((left, right) => left - right),
    );
    expect(mean(sizes.slice(0, half))).toBeLessThan(mean(sizes.slice(half)));
  });

  it("keeps a list to the length it was allowed", () => {
    expect(
      casesOf(listOf(oneOf(["a", "b"]), 3), 200).filter((made) => made.value.length > 3),
    ).toEqual([]);
    expect(casesOf(between(2, 5), 200).filter((made) => made.value < 2 || made.value > 5)).toEqual(
      [],
    );
  });

  it("says which case a law did not hold for, and stops there", async () => {
    await expect(
      holds(between(0, 9), (value) => {
        expect(value).toBeLessThan(0);
      }),
    ).rejects.toThrow(/Does not hold for case 0 \(size 1\)/);
  });

  it("has in it what the laws are there to be tried on", async () => {
    const schemas = casesOf(anySchema, CASES).map((made) => made.value);
    const read = schemas.flatMap((schema) => {
      const outcome = fromJsonSchema(schema);

      return outcome.kind === "ok" ? [outcome.value] : [];
    });
    const fields = read.map((form) => flattenFields(form.fields));
    const withShape = (kind: string): number =>
      fields.filter((all) => all.some((field) => field.shape.kind === kind)).length;
    const resources = read.flatMap((form) => {
      const outcome = resourceFromForm(form);

      return outcome.kind === "ok" ? [outcome.value] : [];
    });
    const outcomes = await Promise.all(schemas.map((schema) => made(schema)));

    expect({
      // Names that are not identifiers, or that the generated code uses itself.
      awkwardNames:
        schemas.filter((schema) =>
          propertyNames(schema).some((name) => !/^[a-z][A-Za-z]*$/.test(name) || name === "id"),
        ).length >= 20,
      groups: withShape("object") >= 10,
      lists: withShape("array") >= 10,
      unread: withShape("unsupported") >= 15,
      choices: withShape("enum") >= 10,
      nullable: fields.filter((all) => all.some((field) => field.nullable)).length >= 10,
      serverOwned: fields.filter((all) => all.some((field) => field.readOnly)).length >= 10,
      // Something a list can be narrowed by, and more than one thing.
      narrowed: resources.filter((resource) => filterFields(resource).length > 0).length >= 30,
      narrowedByMany: resources.filter((resource) => filterFields(resource).length > 2).length >= 5,
      // And most of them are schemas a resource can be made from at all.
      generated: outcomes.filter((outcome) => outcome.kind === "ok").length >= 50,
      // With something said about them: the remarks the laws about omissions read.
      remarkedOn:
        outcomes.filter((outcome) =>
          outcome.diagnostics.some((diagnostic) => diagnostic.severity === "info"),
        ).length >= 15,
    }).toEqual({
      awkwardNames: true,
      groups: true,
      lists: true,
      unread: true,
      choices: true,
      nullable: true,
      serverOwned: true,
      narrowed: true,
      narrowedByMany: true,
      generated: true,
      remarkedOn: true,
    });
  });
});
