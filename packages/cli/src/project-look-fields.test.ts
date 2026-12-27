import { describe, expect, it } from "vitest";

import type { Config } from "./project-look.test-kit.js";
import {
  FORM,
  TABLE,
  PAGE,
  DETAILS,
  PAGES,
  laidOut,
  inProject,
  sound,
  said,
  HOOK,
  written,
  placesOf,
  ascending,
  TWO_SECTIONS,
  unplaced,
} from "./project-look.test-kit.js";

// A form that is given its fields, a section's columns, and what a layout
// names that cannot be placed or is not written. The helpers and what these
// tests are about: `project-look.test-kit.ts`.

// Under one library, where the tests above ask all four: what a kit draws of
// these is rendered under each kit in `examples/golden` (`given-form.test.tsx`),
// and what is held here is what a project's config makes of the whole resource.
describe("a form that is given fields, and a record whose details are chosen", () => {
  it("draws no control for a field the form is given, and a page with no New for want of its value", () =>
    inProject(async ({ synced }) => {
      const plain = sound(await synced(laidOut(undefined)));
      const result = sound(
        await synced(
          laidOut({
            form: [{ title: "Who", fields: ["name", "email"] }],
            given: ["taxId", "address"],
          }),
        ),
      );
      const form = written(result, FORM);

      expect(form).not.toContain('path="taxId"');
      expect(form).not.toContain('path="address');
      expect(form).toContain("  given: SupplierGiven;");
      expect(form).toContain("useSupplierForm(given, startsAgain)");
      expect(form).toContain("  startsAgain?: boolean;");
      // It has a place, and is not one that no section named.
      expect(unplaced(result, "form")).toEqual([
        [
          "project/layout-unplaced",
          "resources.1.layout.form",
          'Supplier\'s form has fields that no section of its layout names: "status", "rating", "notes", "contacts". They are drawn after the sections, in the schema\'s order. Name each in a section to place them.',
        ],
      ]);
      // What is read back is the schema's, whoever sent it.
      expect(written(result, TABLE)).toBe(written(plain, TABLE));
      expect(written(result, DETAILS)).toContain("record.taxId");
      expect(written(result, DETAILS)).toContain("record.address.city");
      // A list of every supplier has no value to give a new one. It edits
      // still, since a record brings its own.
      expect(written(plain, PAGE)).toContain("New supplier");
      expect(written(result, PAGE)).not.toContain("New supplier");
      expect(written(result, PAGE)).toContain("given={page.editing.given}");
      expect(written(result, HOOK)).not.toContain("client.create(");
      expect(written(result, HOOK)).toContain("supplierGivenFrom(record)");
      expect(
        said(result, "info")
          .map(([, , message]) => message)
          .filter((message) => message.includes("no New")),
      ).toEqual([
        'SupplierListPage was written with no New or Import button: "taxId", "address" are given to SupplierForm by the screen that draws it, and a page of the whole list has no value to give. Draw SupplierForm on a screen that knows them.',
      ]);
      expect(said(result, "warning")).toEqual([]);
    }));

  it("shows of a record the fields its details name, in that order, and no others", () =>
    inProject(async ({ synced }) => {
      const details = written(
        sound(
          await synced(
            laidOut({ ...TWO_SECTIONS, details: ["contacts", "createdAt", "name", "address"] }),
          ),
        ),
        DETAILS,
      );

      expect(
        ascending(
          placesOf(details, [
            "record.contacts",
            "record.createdAt",
            "record.name",
            "record.address.city",
          ]),
        ),
      ).toBe(true);
      // Nor the form's sections, which it stands in place of.
      ["record.id", "record.taxId", "record.status", "record.email", "Company"].forEach((other) =>
        expect(details).not.toContain(other),
      );
    }));

  it("leaves out of a record what is blank where the layout says so, a section's title with it", () =>
    inProject(async ({ synced }) => {
      const plain = written(sound(await synced(laidOut(TWO_SECTIONS))), DETAILS);
      const shown = sound(await synced(laidOut({ ...TWO_SECTIONS, detailsBlank: "show" })));
      const hidden = sound(await synced(laidOut({ ...TWO_SECTIONS, detailsBlank: "hide" })));
      const details = written(hidden, DETAILS);

      // "show" is what nothing said means, to the byte.
      expect(written(shown, DETAILS)).toBe(plain);
      expect(plain).toContain("Not set");
      expect(details).not.toContain("Not set");
      expect(details).toContain("record.rating !== undefined");

      // A section whose every field may be blank goes whole.
      const extra = written(
        sound(
          await synced(
            laidOut({
              form: [{ title: "Extra", fields: ["taxId", "rating"] }],
              detailsBlank: "hide",
            }),
          ),
        ),
        DETAILS,
      );

      expect(extra.slice(0, extra.indexOf("Extra")).replace(/\s+/g, " ")).toMatch(
        /\(record\.taxId !== undefined && record\.taxId !== ""\) \|\| record\.rating !== undefined \? \( <Stack[^:?]*$/,
      );
      // What its schema says is always there is not asked about.
      expect(details).not.toContain("record.name !== undefined");
      // The table has a cell for every column whatever the details do.
      expect(written(hidden, TABLE)).toBe(written(shown, TABLE));
    }));

  // For a screen of the app's own, whatever its form is given.
  it("writes what turns the client's answer into the form's, where there are both", () =>
    inProject(async ({ synced }) => {
      const OUTCOME = FORM.replace(/[^/]+\/[^/]+$/, "outcome.ts");
      const outcome = written(sound(await synced(laidOut(undefined))), OUTCOME);

      expect(outcome).toContain("export const supplierOutcome = (");
      expect(outcome).toContain('from "./client"');
      expect(written(sound(await synced(laidOut({ given: ["taxId"] }))), OUTCOME)).toBe(outcome);

      const formless = sound(
        await synced((config) => ({
          ...laidOut(undefined)(config),
          web: { ui: "mui", list: "page" },
        })),
      );

      expect(formless.files.find(({ path }) => path === OUTCOME)?.status).toBe("removed");
    }));
});

describe("a section's columns", () => {
  it("are a grid under Material UI that is one column on a narrow screen, with a wide field across it", () =>
    inProject(async ({ synced }) => {
      const form = written(sound(await synced(laidOut(TWO_SECTIONS))), FORM);

      expect(form).toContain(
        'gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }',
      );
      expect(form).toMatch(
        /gridTemplateColumns: \{\s+xs: "minmax\(0, 1fr\)",\s+sm: "repeat\(2, minmax\(0, 1fr\)\)",\s+md: "repeat\(3, minmax\(0, 1fr\)\)",\s+\}/,
      );
      // `notes` and nothing else takes the whole row.
      expect(form.split('gridColumn: "1 / -1"')).toHaveLength(2);
      expect(form).toMatch(/gridColumn: "1 \/ -1" \}\}>\s+<TextControl path="notes"/);
    }));

  it("are a grid under shadcn that is one column on a narrow screen, with a wide field across it", () =>
    inProject(async ({ synced }) => {
      const form = written(sound(await synced(laidOut(TWO_SECTIONS, "shadcn"))), FORM);

      expect(form).toContain('"grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2"');
      expect(form).toContain(
        '"grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3"',
      );
      expect(form.split("col-span-full")).toHaveLength(2);
      expect(form).toMatch(/<div className="col-span-full">\s+<TextControl path="notes"/);
    }));

  it("widen the dialog the form opens in, and leave it as it was for a form of one column", () =>
    inProject(async ({ synced }) => {
      const widthOf = async (layout: unknown, ui: string): Promise<string> =>
        written(sound(await synced(laidOut(layout, ui))), PAGE);
      const two = { form: [{ columns: 2, fields: ["name", "email"] }] };
      const three = { form: [{ fields: ["name"] }, { columns: 3, fields: ["email", "taxId"] }] };
      const one = { form: [{ title: "Company", fields: ["name", "email"] }] };

      // The record's own dialog (View) is `sm` throughout; the form's is the
      // second, and follows the form's widest section.
      const widths = (page: string): readonly string[] =>
        [...page.matchAll(/maxWidth="(\w+)"/g)].map((match) => match[1] ?? "");

      expect(widths(await widthOf(undefined, "mui"))).toEqual(["sm", "sm"]);
      expect(widths(await widthOf(one, "mui"))).toEqual(["sm", "sm"]);
      expect(widths(await widthOf(two, "mui"))).toEqual(["sm", "md"]);
      expect(widths(await widthOf(three, "mui"))).toEqual(["sm", "lg"]);

      expect(await widthOf(undefined, "shadcn")).not.toContain("sm:max-w-");
      expect(await widthOf(one, "shadcn")).not.toContain("sm:max-w-");
      expect(await widthOf(two, "shadcn")).toContain("sm:max-w-2xl");
      expect(await widthOf(three, "shadcn")).toContain("sm:max-w-4xl");
    }));
});

describe("a layout that names what it cannot place", () => {
  const refused = async (
    layout: unknown,
  ): Promise<readonly (readonly [string, string, string])[]> => {
    const found: (readonly [string, string, string])[] = [];

    await inProject(async ({ synced, read }) => {
      const result = await synced(laidOut(layout));

      expect(result.ok).toBe(false);
      expect(result.files).toEqual([]);
      // Nothing of the resource was written: the run stopped before any file.
      expect(await read(FORM)).toBeUndefined();
      found.push(...said(result, "error"));
    });

    return found;
  };

  const FORM_FIELDS =
    'The form\'s fields: "name", "taxId", "status", "rating", "email", "notes", "address", "contacts".';
  const GIVEABLE =
    'The fields that can be: "name", "taxId", "status", "rating", "email", "notes", "address", "contacts".';
  const COLUMNS =
    'The fields that can be: "id", "name", "taxId", "status", "rating", "email", "notes", "address", "createdAt".';

  it("refuses a name in the form that is no field's, with the fields there are", async () => {
    expect(await refused({ form: [{ fields: ["name"] }, { fields: ["email", "phone"] }] })).toEqual(
      [
        [
          "project/config-invalid",
          "resources.1.layout.form.1.fields.1",
          `"phone" is not a field of Supplier's form. Supplier has no field of that name. ${FORM_FIELDS}`,
        ],
      ],
    );
  });

  it("refuses a field the server fills in, which the form has no control for", async () => {
    expect(await refused({ form: [{ fields: ["id", "name", "createdAt"] }] })).toEqual([
      [
        "project/config-invalid",
        "resources.1.layout.form.0.fields.0",
        `"id" is not a field of Supplier's form. It is one the server fills in, so the form has no control for it. ${FORM_FIELDS}`,
      ],
      [
        "project/config-invalid",
        "resources.1.layout.form.0.fields.2",
        `"createdAt" is not a field of Supplier's form. It is one the server fills in, so the form has no control for it. ${FORM_FIELDS}`,
      ],
    ]);
  });

  it("refuses a field inside a group: a group is placed whole", async () => {
    expect(await refused({ form: [{ fields: ["name", "address.city"] }] })).toEqual([
      [
        "project/config-invalid",
        "resources.1.layout.form.0.fields.1",
        `"address.city" is not a field of Supplier's form. Only a top-level field is placed, by its own name: a group is one unit, laid out inside as it always is. ${FORM_FIELDS}`,
      ],
    ]);
  });

  it("refuses a column that has no line of text to show, and one that is no field's", async () => {
    expect(await refused({ list: ["name", "contacts", "owner"] })).toEqual([
      [
        "project/config-invalid",
        "resources.1.layout.list.1",
        `"contacts" cannot be a column of Supplier's table. A cell shows one line of text, and it has none to show. ${COLUMNS}`,
      ],
      [
        "project/config-invalid",
        "resources.1.layout.list.2",
        `"owner" cannot be a column of Supplier's table. Supplier has no field of that name. ${COLUMNS}`,
      ],
    ]);
  });

  it("refuses to give a field nothing sends, one inside a group and one that is no field's, and a detail that is none", async () => {
    // A detail may be what a table has no cell for: `contacts` is not refused.
    expect(
      await refused({
        given: ["createdAt", "address.city", "owner"],
        details: ["contacts", "owner"],
      }),
    ).toEqual([
      [
        "project/config-invalid",
        "resources.1.layout.given.0",
        `"createdAt" cannot be given to Supplier's form. It is one the server fills in, so nothing sends it: leave it out. ${GIVEABLE}`,
      ],
      [
        "project/config-invalid",
        "resources.1.layout.given.1",
        `"address.city" cannot be given to Supplier's form. Only a top-level field is given, by its own name: a group is given whole. ${GIVEABLE}`,
      ],
      [
        "project/config-invalid",
        "resources.1.layout.given.2",
        `"owner" cannot be given to Supplier's form. Supplier has no field of that name. ${GIVEABLE}`,
      ],
      [
        "project/config-invalid",
        "resources.1.layout.details.1",
        '"owner" cannot be among Supplier\'s details. Supplier has no field of that name. The fields that can be: "id", "name", "taxId", "status", "rating", "email", "notes", "address", "contacts", "createdAt".',
      ],
    ]);
  });

  it("says what is wrong with the form and with the list in one run", async () => {
    expect(
      (await refused({ form: [{ fields: ["nmae"] }], list: ["nmae"] })).map(([, path]) => path),
    ).toEqual(["resources.1.layout.form.0.fields.0", "resources.1.layout.list.0"]);
  });

  it("refuses a shape the file's reader does not take, before any schema is read", async () => {
    expect(
      (
        await refused({
          form: [{ columns: 4, fields: ["name"], span: 2 }, { fields: [] }],
          grid: [],
        })
      ).map(([code, path]) => [code, path]),
    ).toEqual([
      ["project/config-invalid", "resources.1.layout.grid"],
      ["project/config-invalid", "resources.1.layout.form.0.span"],
      ["project/config-invalid", "resources.1.layout.form.0.columns"],
      ["project/config-invalid", "resources.1.layout.form.1.fields"],
    ]);
  });
});

// A field added to the schema after the layout was written is in none of its
// lists. In the form it is drawn all the same. In the table and in the record it
// is not, and somebody who was told nothing looks for it in the service.
describe("a field that a choice of columns or of details leaves out", () => {
  it("is said once for each of the two, by the fields a client sends and not the server's own", () =>
    inProject(async ({ synced }) => {
      const result = sound(
        await synced(
          laidOut({
            list: ["name", "taxId", "status", "rating", "email", "notes"],
            details: ["name", "address"],
          }),
        ),
      );

      // Neither the key nor `createdAt`, which nobody added, and nothing of
      // `contacts` under the table, which could have no column for it.
      expect(unplaced(result, "list")).toEqual([
        [
          "project/layout-unplaced",
          "resources.1.layout.list",
          'Supplier\'s table has no column for a field that its layout does not name: "address". Name it in "list" to show it.',
        ],
      ]);
      expect(unplaced(result, "details")).toEqual([
        [
          "project/layout-unplaced",
          "resources.1.layout.details",
          'A record of Supplier is shown without fields that its layout does not name: "taxId", "status", "rating", "email", "notes", "contacts". Name each in "details" to show them.',
        ],
      ]);
      expect(said(result, "warning")).toEqual([]);
    }));

  it("is not said of a field the form is given, which the layout names already", () =>
    inProject(async ({ synced }) => {
      const result = sound(
        await synced(laidOut({ given: ["taxId", "address"], list: ["name"], details: ["name"] })),
      );

      expect(unplaced(result, "list").map(([, , message]) => message)).toEqual([
        'Supplier\'s table has no column for fields that its layout does not name: "status", "rating", "email", "notes". Name each in "list" to show them.',
      ]);
      expect(unplaced(result, "details").map(([, , message]) => message)).toEqual([
        'A record of Supplier is shown without fields that its layout does not name: "status", "rating", "email", "notes", "contacts". Name each in "details" to show them.',
      ]);
    }));

  it("is nothing to say where there is none, or where there is no choice", () =>
    inProject(async ({ synced }) => {
      const every = ["name", "taxId", "status", "rating", "email", "notes", "address"];
      const whole = sound(await synced(laidOut({ list: every, details: [...every, "contacts"] })));
      const none = sound(await synced(laidOut(undefined)));

      expect([...unplaced(whole, "list"), ...unplaced(whole, "details")]).toEqual([]);
      expect([...unplaced(none, "list"), ...unplaced(none, "details")]).toEqual([]);
    }));
});

describe("a layout that names a field by the name it had", () => {
  it("is told the error before what is only a consequence of it", () =>
    inProject(async ({ synced }) => {
      // `taxId` as it was before a rename. The form is then not given the field
      // it has, and has one no section names.
      const result = await synced(
        laidOut({ form: [{ fields: ["name", "email"] }], given: ["taxNumber"] }),
      );

      expect(result.ok).toBe(false);
      expect(
        result.diagnostics
          .map(({ code, path }) => [code, (path ?? []).join(".")])
          .filter(([, path]) => path?.includes(".layout.")),
      ).toEqual([
        ["project/config-invalid", "resources.1.layout.given.0"],
        ["project/layout-unplaced", "resources.1.layout.form"],
      ]);
    }));
});

describe("a layout for something that is not written", () => {
  const unused = (
    change: (config: Config) => Config,
  ): Promise<readonly (readonly [string, string, string])[]> =>
    new Promise((resolve, reject) => {
      inProject(async ({ synced }) => {
        resolve(
          said(
            sound(await synced((config) => change(laidOut(TWO_SECTIONS)(config)))),
            "warning",
          ).filter(([code]) => code === "project/config-invalid"),
        );
      }).catch(reject);
    });

  it("is said and not refused: a form's sections where no form is asked for", async () => {
    expect(
      await unused((config) => ({ ...config, web: { ui: "mui", list: "page", app: PAGES } })),
    ).toEqual([
      [
        "project/config-invalid",
        "resources.1.layout.form",
        '"layout" lays out Supplier\'s form, and no form was written for it: that takes "state" under "web", and a resource that can be created or updated. The layout does nothing.',
      ],
    ]);
  });

  it("is said and not refused: a table's columns where no table is asked for", async () => {
    expect(await unused((config) => ({ ...config, web: { state: "zustand", ui: "mui" } }))).toEqual(
      [
        [
          "project/config-invalid",
          "resources.1.layout.list",
          '"layout" names the columns of Supplier\'s table, and no table was written for it: that takes "list" under "web", and a resource that can be listed. The layout does nothing.',
        ],
      ],
    );
  });

  it("is said and not refused: what a form is given and what a record shows, with neither written", async () => {
    expect(
      await unused((config) => {
        const base = laidOut({ given: ["taxId"], details: ["name"], detailsBlank: "hide" })(config);

        return { ...base, web: { ui: "mui", list: "table" } };
      }),
    ).toEqual([
      [
        "project/config-invalid",
        "resources.1.layout.given",
        '"layout" names what Supplier\'s form is given, and no form was written for it: that takes "state" under "web", and a resource that can be created or updated. The layout does nothing.',
      ],
      [
        "project/config-invalid",
        "resources.1.layout.details",
        '"layout" names what a record of Supplier shows, and nothing that shows one was written for it: that takes "list" as "page" under "web", and a resource that can be listed. The layout does nothing.',
      ],
      [
        "project/config-invalid",
        "resources.1.layout.detailsBlank",
        '"layout" says what a record of Supplier shows of a blank field, and nothing that shows one was written for it: that takes "list" as "page" under "web", and a resource that can be listed. The layout does nothing.',
      ],
    ]);
  });

  it("is said of a resource that cannot be listed or written, whatever the project draws", async () => {
    expect(
      (
        await unused((config) => ({
          ...config,
          resources: config.resources.map((entry) => ({ ...entry, operations: ["read"] })),
        }))
      ).map(([, path]) => path),
    ).toEqual(["resources.1.layout.form", "resources.1.layout.list"]);
  });
});
