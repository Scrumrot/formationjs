import { describe, expect, it } from "vitest";

import type { RunResult } from "./run.js";
import {
  FOLDER,
  FORM,
  TABLE,
  PAGE,
  DETAILS,
  laidOut,
  inProject,
  sound,
  said,
  written,
  placesOf,
  ascending,
  LIBRARIES,
  TWO_SECTIONS,
} from "./project-look.test-kit.js";

// What a layout does to the form, the table, the page and the record's own
// page, under each library that draws. The helpers and what these tests are
// about: `project-look.test-kit.ts`.

// ---- Layout --------------------------------------------------------------------

describe.each(LIBRARIES)("a resource's layout, drawn by %s", (ui) => {
  it("draws the form's sections in order, each under its title, and what no section names after them", () =>
    inProject(async ({ synced }) => {
      const result = sound(await synced(laidOut(TWO_SECTIONS, ui)));
      const form = written(result, FORM);

      // Titles, and under each its fields in the order the layout gives,
      // which is not the schema's: `notes` is before `email` here.
      expect(
        ascending(
          placesOf(form, [
            "Company",
            'path="name"',
            'path="taxId"',
            'path="notes"',
            "Reaching them",
            'path="email"',
            'path="address.city"',
            // And then what no section names, in the schema's order.
            'path="status"',
            'path="rating"',
            'path="contacts"',
          ]),
        ),
      ).toBe(true);
      // Each control once: a field placed is not also left where it was.
      ["name", "taxId", "notes", "email", "status", "rating"].forEach((field) =>
        expect(form.split(`path="${field}"`)).toHaveLength(2),
      );
    }));

  it("says which fields of the form no section names, and that they are drawn", () =>
    inProject(async ({ synced }) => {
      const result = sound(await synced(laidOut(TWO_SECTIONS, ui)));

      expect(said(result, "info").filter(([code]) => code === "project/layout-unplaced")).toEqual([
        [
          "project/layout-unplaced",
          "resources.1.layout.form",
          'Supplier\'s form has fields that no section of its layout names: "status", "rating", "contacts". They are drawn after the sections, in the schema\'s order. Name each in a section to place them.',
        ],
      ]);
      expect(said(result, "warning")).toEqual([]);

      // Every field placed: nothing to say.
      const whole = sound(
        await synced(
          laidOut(
            {
              form: [
                { columns: 2, fields: ["name", "taxId", "status", "rating", "email", "notes"] },
                { fields: ["address", "contacts"] },
              ],
            },
            ui,
          ),
        ),
      );

      expect(said(whole, "info").filter(([code]) => code === "project/layout-unplaced")).toEqual(
        [],
      );
    }));

  it("gives the table the columns the layout names, in its order, and no others", () =>
    inProject(async ({ synced }) => {
      const plain = written(sound(await synced(laidOut(undefined, ui))), TABLE);
      const chosen = written(sound(await synced(laidOut(TWO_SECTIONS, ui))), TABLE);

      expect(ascending(placesOf(plain, ["row.name", "row.taxId", "row.status", "row.email"]))).toBe(
        true,
      );
      expect(ascending(placesOf(chosen, ["row.status", "row.name", "row.email"]))).toBe(true);
      ["row.taxId", "row.rating", "row.notes", "row.createdAt", "row.address"].forEach((cell) =>
        expect(chosen).not.toContain(cell),
      );
    }));

  it("reads a record in the form's sections, with what the form does not hold after them", () =>
    inProject(async ({ synced }) => {
      const details = written(sound(await synced(laidOut(TWO_SECTIONS, ui))), DETAILS);

      expect(
        ascending(
          placesOf(details, [
            "Company",
            "record.name",
            "record.taxId",
            "record.notes",
            "Reaching them",
            "record.email",
            "record.address.city",
            // What no section names, the server's own among it: a record is
            // read whole, whatever its form asks for.
            "record.id",
            "record.status",
            "record.createdAt",
          ]),
        ),
      ).toBe(true);
    }));

  it("writes what it always wrote for a layout that says nothing", () =>
    inProject(async ({ synced }) => {
      const plain = sound(await synced(laidOut(undefined, ui)));
      const drawn = (result: RunResult): Readonly<Record<string, string>> =>
        Object.fromEntries(
          result.files
            .filter((file) => file.path.startsWith(FOLDER))
            .map((file) => [file.path, file.content]),
        );
      const files = drawn(plain);

      expect(Object.keys(files)).toEqual(expect.arrayContaining([FORM, TABLE, PAGE, DETAILS]));

      // No key at all, a layout with neither half, and a form of no
      // sections: the same files, to the byte, and nothing rewritten.
      const nothings: readonly unknown[] = [{}, { form: [] }];

      await nothings.reduce<Promise<void>>(async (before, layout) => {
        await before;

        const again = sound(await synced(laidOut(layout, ui)));

        expect(again.files.filter((file) => file.status !== "unchanged")).toEqual([]);
        expect(drawn(again)).toEqual(files);
      }, Promise.resolve());

      // One section of one column with nothing over it, holding every field
      // of the form in the schema's order, is the form there always was. A
      // record is then read with those fields first and the server's own
      // after, so its page is the one file that differs.
      const whole = sound(
        await synced(
          laidOut(
            {
              form: [
                {
                  fields: [
                    "name",
                    "taxId",
                    "status",
                    "rating",
                    "email",
                    "notes",
                    "address",
                    "contacts",
                  ],
                },
              ],
            },
            ui,
          ),
        ),
      );

      expect(
        whole.files.filter((file) => file.status !== "unchanged").map((file) => file.path),
      ).toEqual([DETAILS]);
      expect(said(whole, "info").filter(([code]) => code === "project/layout-unplaced")).toEqual(
        [],
      );
    }));
});
