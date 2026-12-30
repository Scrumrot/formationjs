import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { Config, Project } from "./project-look.test-kit.js";
import {
  EXAMPLE,
  EXAMPLE_SHADCN,
  PAGES,
  SCHEMA,
  complaintsOf,
  forBrowser,
  inProject,
  laidOut,
  said,
  sound,
  written,
} from "./project-look.test-kit.js";
import type { RunResult } from "./run.js";

// The lists under a record on its own page ("under", in a layout): what a config may
// name there, what is written for it, and that nothing is written where it is left out.
// What the page does is held in `examples/golden` (`under.test.tsx`), and in the
// browser's run of a created project.

const CONTRACT = {
  title: "Contract",
  type: "object",
  required: ["id", "supplierId", "title"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    supplierId: { type: "string", format: "uuid", "x-formation-references": "Supplier" },
    // Filled in by the server, so no client narrows a list by it.
    signedById: {
      type: "string",
      format: "uuid",
      readOnly: true,
      "x-formation-references": "Supplier",
    },
    // Points at another resource, and at none.
    replacesId: { type: "string", format: "uuid", "x-formation-references": "Contract" },
    otherId: { type: "string", format: "uuid" },
    title: { type: "string", minLength: 1, maxLength: 80 },
  },
};
const CONTRACT_SCHEMA = "schemas/contract.json";

type Entry = Readonly<Record<string, unknown>>;

/** The supplier with this layout and whatever else its entry has, and the contract beside it. */
const contracted =
  (layout: unknown, more: Readonly<{ supplier?: Entry; contract?: Entry; web?: Entry }> = {}) =>
  (config: Config): Config => {
    const base = laidOut(layout)(config);

    return {
      ...base,
      web: { ...base.web, ...more.web },
      resources: [
        ...base.resources
          .filter((entry) => entry["schema"] !== CONTRACT_SCHEMA)
          .map((entry) => (entry["schema"] === SCHEMA ? { ...entry, ...more.supplier } : entry)),
        { schema: CONTRACT_SCHEMA, ...more.contract },
      ],
    };
  };

const withContracts = (body: (project: Project) => Promise<void>): Promise<void> =>
  inProject(async (project) => {
    await writeFile(join(project.root, CONTRACT_SCHEMA), JSON.stringify(CONTRACT), "utf8");
    await body(project);
  });

const UNDER = { under: [{ list: "contracts", by: "supplierId" }] };
const FOLDER = "src/resources/contracts";

/** What a run came to of the project's source. The migrations are written once and are no layout's. */
const textsOf = (result: RunResult): Readonly<Record<string, string>> =>
  Object.fromEntries(
    result.files
      .filter(({ path, status }) => path.startsWith("src/") && status !== "removed")
      .map(({ path, content }) => [path, content ?? ""]),
  );

describe("the lists under a record", () => {
  it("changes the two pages and the module that joins them, and nothing else of the project", () =>
    withContracts(async ({ synced }) => {
      const plain = textsOf(sound(await synced(contracted(undefined))));
      const result = sound(await synced(contracted(UNDER)));
      const under = textsOf(result);
      const changed = Object.keys(under).filter((path) => under[path] !== plain[path]);

      expect([...changed].sort()).toEqual([
        `${FOLDER}/ContractListPage.tsx`,
        `${FOLDER}/ContractListTable.tsx`,
        `${FOLDER}/useContractListPage.ts`,
        "src/resources/suppliers/SupplierDetailsPage.tsx",
        PAGES,
      ]);
      // The page of one resource knows nothing of the other's folder.
      expect(written(result, "src/resources/suppliers/SupplierDetailsPage.tsx")).not.toContain(
        "contracts",
      );
      expect(written(result, PAGES)).toContain("const SupplierContractsList = (");
      expect(written(result, PAGES)).toContain("under={{ supplierId: record.id }}");

      // And taken out of the config, every file is what it was.
      expect(textsOf(sound(await synced(contracted(undefined))))).toEqual(plain);
    }));

  it("has New only there, where the form is given the field", () =>
    withContracts(async ({ synced }) => {
      const given = { layout: { given: ["supplierId"] } };
      const alone = sound(await synced(contracted(undefined, { contract: given })));
      const result = sound(await synced(contracted(UNDER, { contract: given })));
      const notes = (run: RunResult) =>
        said(run, "info")
          .map(([, , message]) => message)
          .filter((message) => message.startsWith("ContractListPage was written with no New"));

      expect(written(alone, `${FOLDER}/ContractListPage.tsx`)).not.toContain("New contract");
      expect(written(result, `${FOLDER}/ContractListPage.tsx`)).toContain("New contract");
      expect(written(result, `${FOLDER}/useContractListPage.ts`)).toContain(
        "given: { supplierId: under.supplierId }",
      );
      // Import is there for neither: a file's rows say for themselves what they point at.
      expect(written(result, `${FOLDER}/ContractListPage.tsx`)).not.toContain("Import");
      expect(notes(alone)).toHaveLength(1);
      expect(notes(result)).toEqual([
        expect.stringContaining("The button is there where the list is drawn under the record"),
      ]);
    }));

  it("draws a table that was told to leave the field out, and hands it nothing to leave out", () =>
    withContracts(async ({ synced }) => {
      const result = sound(
        await synced(contracted(UNDER, { contract: { layout: { list: ["title"] } } })),
      );

      expect(written(result, `${FOLDER}/ContractListTable.tsx`)).not.toMatch(/\bwithout\?/);
      expect(written(result, `${FOLDER}/ContractListPage.tsx`)).not.toContain("without=");
      expect(written(result, `${FOLDER}/useContractListPage.ts`)).toContain("under");
    }));

  it("lists a resource under itself, and two under one record", () =>
    withContracts(async ({ synced }) => {
      const result = sound(
        await synced(
          contracted(UNDER, {
            contract: { layout: { under: [{ list: "contracts", by: "replacesId" }] } },
          }),
        ),
      );
      const pages = written(result, PAGES);

      expect(pages).toContain("const ContractContractsList = (");
      expect(pages).toContain("under={{ replacesId: record.id }}");
      expect(pages).toContain("under={{ supplierId: record.id }}");
      expect(written(result, `${FOLDER}/useContractListPage.ts`)).toMatch(
        /export type ContractListPageUnder =\s*\|? ?Readonly<\{ supplierId: string \}>\s*\|\s*Readonly<\{ replacesId: string \}>/,
      );
    }));

  // What `examples/golden` has none of: a state with moves beside the field the form is
  // given, a list held by either of two fields, and one whose only control is the field's.
  it(
    "compiles with a state to start, with two fields to be held by, and with nothing left to narrow",
    () =>
      withContracts(async ({ root, synced }) => {
        const status = {
          type: "string",
          enum: ["draft", "signed"],
          default: "draft",
          "x-formation-moves": { draft: ["signed"] },
        };
        const { id, supplierId } = CONTRACT.properties;

        await writeFile(
          join(root, CONTRACT_SCHEMA),
          JSON.stringify({ ...CONTRACT, properties: { ...CONTRACT.properties, status } }),
          "utf8",
        );
        await writeFile(
          join(root, "schemas/link.json"),
          JSON.stringify({
            title: "Link",
            type: "object",
            required: ["id", "supplierId"],
            properties: { id, supplierId },
          }),
          "utf8",
        );

        const result = sound(
          await synced((config) => {
            const base = contracted(
              { under: [...UNDER.under, { list: "links", by: "supplierId" }] },
              {
                contract: {
                  layout: {
                    given: ["supplierId"],
                    under: [{ list: "contracts", by: "replacesId" }],
                  },
                },
              },
            )(config);

            return { ...base, resources: [...base.resources, { schema: "schemas/link.json" }] };
          }),
        );
        const hook = written(result, `${FOLDER}/useContractListPage.ts`);

        // Given the supplier it is under, and the word a contract starts as. Under another
        // contract there is no supplier to give, and so no New.
        expect(hook).toMatch(/given: \{ supplierId: under\.supplierId, status: "draft" \}/);
        expect(hook).toContain('create: heldBy !== "supplierId" ||');
        // Its one control is the one that is not drawn, and with it goes the bar.
        expect(written(result, "src/resources/links/LinkListPage.tsx")).toMatch(
          /page\.heldBy !== "supplierId" \? \(\s*<(?:Stack|Box)[^>]*\s+component="form"\s+role="search"/,
        );
        expect(complaintsOf(forBrowser(result))).toEqual([]);
      }),
    180_000,
  );

  it("is what it was with the list said to be one", () =>
    withContracts(async ({ synced }) => {
      const plain = textsOf(sound(await synced(contracted(UNDER))));

      expect(Object.keys(plain)).toContain(`${FOLDER}/ContractListPage.tsx`);
      expect(
        textsOf(sound(await synced(contracted({ under: [{ ...UNDER.under[0], as: "list" }] })))),
      ).toEqual(plain);
    }));

  it("refuses what cannot be drawn, where it is written", () =>
    withContracts(async ({ synced }) => {
      const refused = async (
        under: unknown,
        more: Parameters<typeof contracted>[1] = {},
      ): Promise<readonly (readonly [string, string])[]> =>
        said(await synced(contracted({ under }, more)), "error").map(([, path, message]) => [
          path,
          message,
        ]);
      const AT = "resources.1.layout.under";
      const one = (list: string, by: string) => [{ list, by }];

      expect(await refused(one("contract", "supplierId"))).toEqual([
        [`${AT}.0.list`, expect.stringContaining('"contract" is the path of no resource')],
      ]);
      expect(
        await refused(one("contracts", "supplierId"), {
          contract: { operations: ["read", "create"] },
        }),
      ).toEqual([[`${AT}.0.list`, expect.stringContaining("Contract cannot be listed")]]);
      expect(await refused(one("contracts", "nothing"))).toEqual([
        [`${AT}.0.by`, expect.stringContaining('"nothing" is not a field of Contract')],
      ]);
      expect(await refused(one("contracts", "otherId"))).toEqual([
        [`${AT}.0.by`, expect.stringContaining("does not say whose key it holds")],
      ]);
      expect(await refused(one("contracts", "replacesId"))).toEqual([
        [`${AT}.0.by`, expect.stringContaining("It points at another resource.")],
      ]);
      expect(await refused(one("contracts", "signedById"))).toEqual([
        [`${AT}.0.by`, expect.stringContaining('cannot be narrowed by "signedById"')],
      ]);
      expect(
        await refused(one("contracts", "supplierId"), {
          supplier: { operations: ["list", "create"] },
        }),
      ).toEqual([[AT, expect.stringContaining('Add "read" to its operations')]]);
      expect(await refused(one("contracts", "supplierId"), { web: { app: undefined } })).toEqual([
        [
          AT,
          expect.stringContaining('the module that does that is the one "app" under "web" names'),
        ],
      ]);
      expect(await refused([{ list: "contracts", by: "supplierId", as: "stream" }])).toEqual([
        [
          `${AT}.0.as`,
          expect.stringContaining('Add "follow": true to the resource at "contracts"'),
        ],
      ]);
    }));
});

const SIGNED = { type: "string", format: "date-time", readOnly: true };
const STREAMED = { under: [{ list: "contracts", by: "supplierId", as: "stream" }] };

/** The contracts beside the supplier, each with when it was made, so that their list can be followed. */
const withStreams = (
  body: (project: Project) => Promise<void>,
  more: Readonly<Record<string, unknown>> = {},
): Promise<void> =>
  inProject(async (project) => {
    await writeFile(
      join(project.root, CONTRACT_SCHEMA),
      JSON.stringify({
        ...CONTRACT,
        required: [...CONTRACT.required, "createdAt"],
        properties: { ...CONTRACT.properties, ...more, createdAt: SIGNED },
      }),
      "utf8",
    );
    await body(project);
  });

describe("the records under a record as a stream", () => {
  it("adds two files and changes the page that draws them, and nothing else of the project", () =>
    withStreams(async ({ synced }) => {
      const followed = { contract: { follow: true } };
      const plain = textsOf(sound(await synced(contracted(undefined, followed))));
      const result = sound(await synced(contracted(STREAMED, followed)));
      const under = textsOf(result);
      const pages = written(result, PAGES);

      expect(
        Object.keys(under)
          .filter((path) => under[path] !== plain[path])
          .sort(),
      ).toEqual([
        `${FOLDER}/ContractStream.tsx`,
        `${FOLDER}/useContractStream.ts`,
        "src/resources/suppliers/SupplierDetailsPage.tsx",
        PAGES,
      ]);
      expect(pages).toContain("const SupplierContractsList = (");
      expect(pages).toContain("<ContractStream");
      // Taken out again, every file is what it was, and the two are gone.
      expect(textsOf(sound(await synced(contracted(undefined, followed))))).toEqual(plain);
    }));

  it("has the form where a list would have New, and says so of one with no New of its own", () =>
    withStreams(async ({ synced }) => {
      const drawnWith = async (given: readonly string[], operations?: readonly string[]) => {
        const result = sound(
          await synced(
            contracted(STREAMED, {
              contract: {
                follow: true,
                layout: { given },
                ...(operations === undefined ? {} : { operations }),
              },
            }),
          ),
        );

        return {
          form: written(result, `${FOLDER}/ContractStream.tsx`).includes("<ContractForm"),
          notes: said(result, "info")
            .map(([, , message]) => message)
            .filter((message) => message.startsWith("ContractListPage was written with no New")),
        };
      };

      expect(await drawnWith(["supplierId"])).toEqual({
        form: true,
        notes: [expect.stringContaining("The form is there where they are drawn as a stream")],
      });
      // Given more than the record, it is for a screen that knows the rest.
      expect(await drawnWith(["supplierId", "otherId"])).toEqual({
        form: false,
        notes: [expect.stringContaining("Draw ContractForm")],
      });
    }));

  // The shapes `examples/golden` has none of. Held by either of two fields, with the form
  // under one of them alone and a state to start; a list under one record and a stream
  // under another; a record of a resource with a numbered key; one with nothing to say but
  // when it was made; one nobody can make; and values that are groups, lists and blank.
  it.each(["mui", "shadcn"])(
    "compiles in every shape it is written in, with %s",
    (ui) =>
      withStreams(
        async ({ root, synced }) => {
          const { id, supplierId } = CONTRACT.properties;
          const schema = (name: string, properties: Readonly<Record<string, unknown>>) =>
            writeFile(
              join(root, `schemas/${name.toLowerCase()}.json`),
              JSON.stringify({
                title: name,
                type: "object",
                required: Object.keys(properties).filter((key) => key !== "maybe"),
                properties,
              }),
              "utf8",
            );
          const depotId = { type: "integer", "x-formation-references": "Depot" };

          await schema("Depot", {
            id: { type: "integer", readOnly: true },
            name: { type: "string" },
          });
          await schema("Mark", { id, supplierId, createdAt: SIGNED });
          await schema("Visit", {
            id,
            depotId,
            supplierId,
            maybe: { type: ["string", "null"] },
            seen: { type: "object", required: ["by"], properties: { by: { type: "string" } } },
            tags: { type: "array", items: { type: "string" } },
            loud: { type: "boolean", default: false },
            on: { type: "string", format: "date" },
            createdAt: SIGNED,
          });
          await schema("Reading", { id, depotId, value: { type: "number" }, createdAt: SIGNED });

          const result = sound(
            await synced((config) => {
              const base = contracted(
                {
                  under: [
                    ...STREAMED.under,
                    { list: "marks", by: "supplierId", as: "stream" },
                    { list: "visits", by: "supplierId" },
                  ],
                },
                {
                  web: { ui },
                  contract: {
                    follow: true,
                    layout: {
                      given: ["supplierId"],
                      under: [{ list: "contracts", by: "replacesId", as: "stream" }],
                    },
                  },
                },
              )(config);

              return {
                ...base,
                resources: [
                  ...base.resources,
                  {
                    schema: "schemas/depot.json",
                    layout: {
                      under: [
                        { list: "visits", by: "depotId", as: "stream" },
                        { list: "readings", by: "depotId", as: "stream" },
                      ],
                    },
                  },
                  { schema: "schemas/mark.json", follow: true },
                  { schema: "schemas/visit.json", follow: true },
                  {
                    schema: "schemas/reading.json",
                    follow: true,
                    operations: ["list", "read"],
                  },
                ],
              };
            }),
          );
          const hook = written(result, `${FOLDER}/useContractStream.ts`);
          const pages = written(result, PAGES);

          expect(hook).toMatch(
            /ContractStreamUnder =\s*\|? ?Readonly<\{ supplierId: string \}>\s*\|\s*Readonly<\{ replacesId: string \}>/,
          );
          expect(hook).toContain('status: "draft"');
          // The one is drawn both ways, each by its own component.
          expect(written(result, "src/resources/visits/useVisitStream.ts")).toContain(
            "Readonly<{ depotId: number }>",
          );
          expect(pages).toMatch(/const SupplierVisitsList = [^]*?<VisitListPage/);
          expect(pages).toMatch(/const DepotVisitsList = [^]*?<VisitStream/);
          expect(written(result, "src/resources/readings/ReadingStream.tsx")).not.toContain(
            "<ReadingForm",
          );
          expect(complaintsOf(forBrowser(result), ui === "mui" ? EXAMPLE : EXAMPLE_SHADCN)).toEqual(
            [],
          );
        },
        {
          status: {
            type: "string",
            enum: ["draft", "signed"],
            default: "draft",
            "x-formation-moves": { draft: ["signed"] },
          },
        },
      ),
    240_000,
  );
});
