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
  unplaced,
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

      expect(unplaced(result, "form")).toEqual([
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

      expect(unplaced(whole, "form")).toEqual([]);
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
            "record.status",
            "record.createdAt",
          ]),
        ),
      ).toBe(true);
    }));

  it("leaves the key the service makes off a record's page, and shows it where a layout names it", () =>
    inProject(async ({ synced }) => {
      // It led every record's page: thirty-six characters over whatever the record is about.
      const plain = written(sound(await synced(laidOut({}, ui))), DETAILS);
      const sectioned = written(sound(await synced(laidOut(TWO_SECTIONS, ui))), DETAILS);
      const named = written(sound(await synced(laidOut({ details: ["id", "name"] }, ui))), DETAILS);

      [plain, sectioned].forEach((details) => {
        expect(details).toContain("record.name");
        expect(details).not.toContain("record.id");
        // And whoever reads the file is told where it went, and how to have it back.
        expect(details).toContain(
          'Not shown: id, the key the service makes. Name it in the resource\'s "layout" (under "details")',
        );
      });
      expect(ascending(placesOf(named, ["record.id", "record.name"]))).toBe(true);
      expect(named).not.toContain("Not shown: id");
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
      // after. The one field that moved by it was the key the service makes,
      // which is on neither page now, so no file differs.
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
      ).toEqual([]);
      expect(unplaced(whole, "form")).toEqual([]);
    }));
});
