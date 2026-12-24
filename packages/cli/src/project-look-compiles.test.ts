import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeResource } from "./resource.js";
import type { Config } from "./project-look.test-kit.js";
import {
  REPOSITORY,
  run,
  FORM,
  TABLE,
  PAGE,
  DETAILS,
  PAGES,
  THEME,
  web,
  laidOut,
  inProject,
  sound,
  written,
  TWO_SECTIONS,
  complaintsOf,
  forBrowser,
  TOKENS,
} from "./project-look.test-kit.js";

// That what a layout and a theme write compiles, and that a resource with no
// layout is written as it always was. The helpers and what these tests are
// about: `project-look.test-kit.ts`.

// ---- Whether it compiles, and whether no layout is what it was -------------------

/** Something agreed with a supplier: a record that points at another, which its table shows by name. */
const CONTRACT = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Contract",
  type: "object",
  required: ["id", "title", "supplierId"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    title: { type: "string", minLength: 1, maxLength: 200 },
    supplierId: {
      type: "string",
      format: "uuid",
      title: "Supplier",
      "x-formation-references": "Supplier",
    },
    startsOn: { type: "string", format: "date" },
  },
} as const;

const CONTRACT_SCHEMA = "schemas/contract.json";
const CONTRACT_TABLE = "src/resources/contracts/ContractListTable.tsx";
const CONTRACT_PAGE = "src/resources/contracts/ContractListPage.tsx";

/** A project of the template's task, a supplier and a contract with a supplier, the last two laid out. */
const threeResources =
  (contract: unknown) =>
  (config: Config): Config => {
    const base = laidOut(TWO_SECTIONS)(config);

    return {
      ...base,
      web: web("mui", { theme: TOKENS }),
      resources: [
        ...base.resources.filter((entry) => entry["schema"] !== CONTRACT_SCHEMA),
        { schema: CONTRACT_SCHEMA, ...(contract === undefined ? {} : { layout: contract }) },
      ],
    };
  };

describe("a project with a layout and a theme", () => {
  it(
    "typechecks, under the settings and against the libraries a created app has",
    () =>
      inProject(async ({ root, synced }) => {
        await writeFile(join(root, CONTRACT_SCHEMA), JSON.stringify(CONTRACT, null, 2), "utf8");

        // A table shows the record a field points at by its name, and is
        // handed those names by its page (`related`).
        const plain = sound(await synced(threeResources(undefined)));
        const HANDED = /<ContractListTable[^>]*\brelated=/;

        expect(written(plain, CONTRACT_TABLE)).toContain("related");
        expect(written(plain, CONTRACT_PAGE)).toMatch(HANDED);

        // With columns chosen and that field not among them, the table takes
        // nothing for it, and a page that still handed it would not compile.
        const result = sound(
          await synced(
            threeResources({
              form: [{ title: "Agreement", columns: 3, fields: ["supplierId", "title"] }],
              list: ["title", "startsOn"],
            }),
          ),
        );
        const files = forBrowser(result);

        expect(written(result, CONTRACT_TABLE)).not.toContain("related");
        expect(written(result, CONTRACT_PAGE)).not.toMatch(HANDED);

        expect(files.map((file) => file.path)).toEqual(
          expect.arrayContaining([FORM, TABLE, PAGE, DETAILS, PAGES, THEME]),
        );
        expect(complaintsOf(files)).toEqual([]);

        // And the check is one that can fail: a theme handed what
        // `createTheme` does not take is told so, by MUI's own types.
        const misused = files.map((file) =>
          file.path === THEME
            ? {
                ...file,
                content: file.content.replace(
                  'MuiTable: { defaultProps: { size: "small" } }',
                  'MuiTable: { defaultProps: { size: "tiny" } }',
                ),
              }
            : file,
        );

        expect(complaintsOf(misused).map((line) => line.split(":")[0])).toEqual([`/${THEME}`]);
      }),
    180_000,
  );
});

describe("a project with a form that is given its fields", () => {
  // The four state choices are compiled in `examples/golden`, whose targets
  // each hold such a form. What is held here is what one resource cannot
  // show: a given field that points at another record, in an app's pages.
  it(
    "typechecks, whether the field that points is shown, picked, or neither",
    () =>
      inProject(async ({ root, synced }) => {
        // Three resources of one shape in one project, so that the libraries'
        // types are read once and not once for each layout.
        const laid: readonly (readonly [title: string, layout: unknown])[] = [
          // Shown in the table and not on the record's page, and the form
          // given every field it has.
          ["Contract", { given: ["supplierId", "title", "startsOn"], details: ["title"] }],
          // In nothing: no page asks a supplier's name.
          ["Lease", { given: ["supplierId"], list: ["title"], details: ["title"] }],
          // Picked in the form, and in neither of the others.
          ["Loan", { list: ["title"], details: ["startsOn", "title"] }],
        ];
        const schemaOf = (title: string): string => `schemas/${title.toLowerCase()}.json`;

        await Promise.all(
          laid.map(([title]) =>
            writeFile(
              join(root, schemaOf(title)),
              JSON.stringify({ ...CONTRACT, title }, null, 2),
              "utf8",
            ),
          ),
        );

        const result = sound(
          await synced((config) => {
            const base = laidOut(TWO_SECTIONS)(config);

            return {
              ...base,
              resources: [
                ...base.resources,
                ...laid.map(([title, layout]) => ({ schema: schemaOf(title), layout })),
              ],
            };
          }),
        );
        const files = forBrowser(result);

        // Each is among what is compiled, or it was not asked about.
        expect(files.map((file) => file.path)).toEqual(
          expect.arrayContaining(
            laid.map(
              ([title]) => `src/resources/${title.toLowerCase()}s/${title}Form/${title}Form.tsx`,
            ),
          ),
        );
        expect(complaintsOf(files)).toEqual([]);
      }),
    300_000,
  );
});

describe.each([
  ["mui@9", "zustand-mui9"],
  ["mui@7", "zustand-mui7"],
  ["shadcn", "zustand-shadcn"],
] as const)("a resource with no layout, drawn by %s", (ui, target) => {
  // `examples/golden` holds what the generators wrote before there was a
  // layout to give them, committed. A resource generated now, the way that
  // example generates its own, has to be those files: a layout is something
  // a project may add, and never something a project that has none pays for.
  const GOLDEN = join(REPOSITORY, "examples/golden");
  const HELD = join(GOLDEN, "src/generated", target, "resources/orders");
  const DRAWN = [
    "OrderForm/OrderForm.tsx",
    "OrderForm/controls.tsx",
    "OrderListTable.tsx",
    "OrderListPage.tsx",
    "useOrderListPage.ts",
    "OrderDetails.tsx",
    "OrderDetailsPage.tsx",
    // Not drawn by the kit, and here all the same: what the page asks is
    // written by an emitter that later gained a second way to ask (`data`),
    // and a project that names none is promised the file it had.
    "useOrderDetailsPage.ts",
  ];

  it("is byte for byte what examples/golden holds", async () => {
    const directory = await mkdtemp(join(tmpdir(), "formation-look-golden-"));

    try {
      // What the example's own run finds above it: how the repository
      // formats, and where a copied-in kit's components are.
      await copyFile(join(REPOSITORY, ".prettierrc.json"), join(directory, ".prettierrc.json"));
      await copyFile(join(GOLDEN, "components.json"), join(directory, "components.json"));

      const result = sound(
        await executeResource(
          join(GOLDEN, "schemas/order.json"),
          {
            api: "hono",
            client: "fetch",
            state: "zustand",
            ui,
            list: "page",
            operations: [],
            out: "resources",
            ...run,
          },
          directory,
        ),
      );

      expect(result.ok).toBe(true);
      expect((await readdir(HELD)).length).toBeGreaterThan(DRAWN.length);

      const pairs = await Promise.all(
        DRAWN.map(async (file) => ({
          file,
          now: await readFile(join(directory, "resources/orders", file), "utf8"),
          held: await readFile(join(HELD, file), "utf8"),
        })),
      );

      pairs.forEach(({ file, now, held }) =>
        expect({ file, text: now }).toEqual({ file, text: held }),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
