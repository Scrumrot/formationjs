import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Diagnostic } from "@formationjs/core";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { executeCreate, executeSync } from "./project.js";
import { executeResource } from "./resource.js";
import type { RunResult } from "./run.js";
import { parseManifest } from "./write.js";

// What an app looks like, as data in its config: `layout` on a resource and
// `theme` under `web`.
//
// What is asserted here is a project, synced: what a layout does to the form,
// the table, the page and the record's own page under each library that
// draws; what is said and what is refused, at the place in the config it was
// written; and the theme's module, written, changed and taken away. That
// each key's own shape is held to its rules is `shape.test.ts` in
// `@formationjs/project`, where the file is read.
//
// Two things are held with it that are not about what a layout does. With no
// `layout` a resource is written as it always was, byte for byte: against
// what `examples/golden` has committed, and against a layout that says
// nothing. And what is written compiles, under the settings and against the
// libraries a created app has.

type Config = Readonly<{
  server: Readonly<Record<string, unknown>>;
  web?: Readonly<Record<string, unknown>>;
  resources: readonly Readonly<Record<string, unknown>>[];
}>;

type Project = Readonly<{
  root: string;
  read: (path: string) => Promise<string | undefined>;
  /** The project's config changed, written back, and the project synced. */
  synced: (change: (config: Config) => Config) => Promise<RunResult>;
}>;

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

const run = { force: false, dryRun: false };

/**
 * A supplier: fields of every kind a layout has to place or refuse. Two the
 * server fills (`id`, `createdAt`), a group that is always there (`address`),
 * a list (`contacts`), and plain ones to put in sections.
 */
const SUPPLIER = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Supplier",
  type: "object",
  required: ["id", "name", "status", "email", "address", "createdAt"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    name: { type: "string", minLength: 1, maxLength: 200 },
    taxId: { type: "string", maxLength: 40, title: "Tax ID" },
    status: { type: "string", enum: ["prospect", "approved"], default: "prospect" },
    rating: { type: "integer", minimum: 1, maximum: 5 },
    email: { type: "string", format: "email" },
    notes: { type: "string", maxLength: 2000 },
    address: {
      type: "object",
      required: ["city"],
      properties: {
        city: { type: "string", minLength: 1, maxLength: 100 },
        postcode: { type: "string", maxLength: 20 },
      },
    },
    contacts: {
      type: "array",
      items: {
        type: "object",
        required: ["name"],
        properties: { name: { type: "string", minLength: 1, maxLength: 100 } },
      },
    },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
} as const;

const SCHEMA = "schemas/supplier.json";
const FOLDER = "src/resources/suppliers";
const FORM = `${FOLDER}/SupplierForm/SupplierForm.tsx`;
const TABLE = `${FOLDER}/SupplierListTable.tsx`;
const PAGE = `${FOLDER}/SupplierListPage.tsx`;
const DETAILS = `${FOLDER}/SupplierDetails.tsx`;
const PAGES = "src/web/pages.tsx";
const THEME = "src/web/theme.ts";

/** Everything a project can be asked to draw, and the module that lists the pages. */
const web = (ui: string, more: Readonly<Record<string, unknown>> = {}) => ({
  state: "zustand",
  ui,
  list: "page",
  app: PAGES,
  ...more,
});

/**
 * A config with the supplier in it, with this layout. The template's own
 * resource stays where it is, first: the supplier is `resources.1`.
 */
const laidOut =
  (layout: unknown, ui = "mui") =>
  (config: Config): Config => ({
    ...config,
    server: { ...config.server, client: "fetch" },
    web: web(ui),
    resources: [
      ...config.resources.filter((entry) => entry["schema"] !== SCHEMA),
      { schema: SCHEMA, ...(layout === undefined ? {} : { layout }) },
    ],
  });

/** A config with this theme, and whatever else is to be different under `web`. */
const themed =
  (theme: unknown, more: Readonly<Record<string, unknown>> = {}, ui = "mui") =>
  (config: Config): Config => ({
    ...config,
    server: { ...config.server, client: "fetch" },
    web: { ...web(ui, more), ...(theme === undefined ? {} : { theme }) },
    resources: [
      ...config.resources.filter((entry) => entry["schema"] !== SCHEMA),
      { schema: SCHEMA },
    ],
  });

/**
 * A TypeScript service, created from the template and given the supplier's
 * schema. A new one for each test: a run leaves a manifest, and what the
 * next run does depends on it.
 */
const inProject = async (body: (project: Project) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-look-"));
  const root = join(directory, "app");
  const path = join(root, "formation.config.json");

  try {
    // How the repository formats, above the project as it is above every
    // example: what is asserted of a file's text is that text at that width.
    await copyFile(join(REPOSITORY, ".prettierrc.json"), join(directory, ".prettierrc.json"));

    const created = await executeCreate(
      "app",
      { ...run, cli: "^0.0.0", template: "service", auth: "none" },
      directory,
    );

    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

    await writeFile(join(root, SCHEMA), JSON.stringify(SUPPLIER, null, 2), "utf8");
    await body({
      root,
      read: (file) => readFile(join(root, file), "utf8").catch(() => undefined),
      synced: async (change) => {
        await writeFile(
          path,
          JSON.stringify(change(JSON.parse(await readFile(path, "utf8")) as Config), null, 2),
          "utf8",
        );

        return executeSync(run, root);
      },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/** A run that has to have worked for the test to mean anything, or why it did not. */
const sound = (result: RunResult): RunResult => {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));

  return result;
};

const said = (
  result: RunResult,
  severity: Diagnostic["severity"],
): readonly (readonly [string, string, string])[] =>
  result.diagnostics
    .filter((diagnostic) => diagnostic.severity === severity)
    .map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join("."), diagnostic.message]);

const written = (result: RunResult, path: string): string =>
  result.files.find((file) => file.path === path)?.content ?? "";

/** Where each of these is in a text, in the order given: ascending where the text has them in that order. */
const placesOf = (text: string, parts: readonly string[]): readonly number[] =>
  parts.map((part) => text.indexOf(part));

const ascending = (places: readonly number[]): boolean =>
  places.every((place, index) => place >= 0 && (index === 0 || place > (places[index - 1] ?? -1)));

/** The four ways a project names what draws: each has to lay a form out. */
const LIBRARIES = ["mui", "mui@7", "mui@9", "shadcn"] as const;

const TWO_SECTIONS = {
  form: [
    { title: "Company", columns: 2, fields: ["name", "taxId", "notes"], wide: ["notes"] },
    { title: "Reaching them", columns: 3, fields: ["email", "address"] },
  ],
  list: ["status", "name", "email"],
} as const;

// ---- Whether it compiles ------------------------------------------------------

/**
 * A project with everything a generated web side imports installed, and the
 * settings a created app is checked under. The files of a synced project are
 * compiled as if they were in it, from memory: nothing is written there, so
 * a failed run leaves nothing in a committed example. The way
 * `project-web.test.ts` asks the same question of a Rust project's web side.
 */
const EXAMPLE = join(REPOSITORY, "examples/golden-app-fullstack/");
const AT = "unwritten-look";

const canonical = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

const complaintsOf = (
  files: readonly Readonly<{ path: string; content: string }>[],
): readonly string[] => {
  const settings = join(EXAMPLE, "tsconfig.json");
  const { options } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(settings, ts.sys.readFile).config,
    ts.sys,
    EXAMPLE,
    undefined,
    settings,
  );
  const texts = new Map(
    files.map((file) => [canonical(join(EXAMPLE, AT, file.path)), file.content]),
  );
  const folders = new Set(
    [...texts.keys()].flatMap((path) =>
      path
        .split("/")
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join("/")),
    ),
  );
  const real = ts.createCompilerHost(options);
  const host: ts.CompilerHost = {
    ...real,
    fileExists: (path) => texts.has(canonical(path)) || real.fileExists(path),
    readFile: (path) => texts.get(canonical(path)) ?? real.readFile(path),
    directoryExists: (path) =>
      folders.has(canonical(path)) || (real.directoryExists?.(path) ?? false),
    getSourceFile: (path, version, ...rest) => {
      const text = texts.get(canonical(path));

      return text === undefined
        ? real.getSourceFile(path, version, ...rest)
        : ts.createSourceFile(path, text, version, true);
    },
  };

  return ts
    .getPreEmitDiagnostics(
      ts.createProgram({
        rootNames: files.map((file) => join(EXAMPLE, AT, file.path)),
        options,
        host,
      }),
    )
    .map(
      (diagnostic) =>
        `${canonical(diagnostic.file?.fileName ?? "").replace(canonical(join(EXAMPLE, AT)), "")}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
};

/** The TypeScript a browser is sent, of what a run wrote: every resource's folder and the two modules beside the pages. */
const forBrowser = (result: RunResult): readonly Readonly<{ path: string; content: string }>[] =>
  result.files.filter(
    (file) =>
      /\.tsx?$/.test(file.path) &&
      (file.path.startsWith("src/resources/") || file.path.startsWith("src/web/")),
  );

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

// ---- Theme ---------------------------------------------------------------------

const TOKENS = {
  mode: "system",
  primary: "#0b6e4f",
  secondary: "#c2410c",
  radius: 10,
  density: "compact",
  font: '"Segoe UI", system-ui, sans-serif',
} as const;

describe("a project's theme", () => {
  it("is written beside the module of pages, formatted, from the tokens in the config", () =>
    inProject(async ({ synced, read }) => {
      const result = sound(await synced(themed(TOKENS)));
      const theme = (await read(THEME)) ?? "";

      expect(result.files.find((file) => file.path === THEME)?.status).toBe("written");
      expect(written(result, THEME)).toBe(theme);
      expect(theme.startsWith("// Generated by @formationjs/cli.")).toBe(true);
      expect(theme).toContain('import { createTheme } from "@mui/material";');
      expect(theme).toContain("export const theme = createTheme({");
      expect(theme).toContain(
        'light: { palette: { primary: { main: "#0b6e4f" }, secondary: { main: "#c2410c" } } },',
      );
      expect(theme).toContain("shape: { borderRadius: 10 },");
      expect(theme).toContain("typography: { fontFamily: '\"Segoe UI\", system-ui, sans-serif' },");
      expect(theme).toContain('MuiTextField: { defaultProps: { size: "small" } },');
      // Recorded, as everything a sync writes is: the next one knows it.
      expect(Object.keys(parseManifest(await read(".formation/manifest.json")).files)).toContain(
        THEME,
      );
    }));

  it("goes where the module of pages is, wherever that is", () =>
    inProject(async ({ synced, read }) => {
      sound(await synced(themed({ mode: "dark" }, { app: "src/front/routes.tsx" })));

      expect(await read("src/front/theme.ts")).toContain('palette: { mode: "dark" }');
      expect(await read(THEME)).toBeUndefined();
    }));

  it("is left alone by a sync that changes nothing, and written again when a token changes", () =>
    inProject(async ({ synced, read }) => {
      sound(await synced(themed(TOKENS)));

      const again = sound(await synced(themed(TOKENS)));

      expect(again.files.filter((file) => file.status !== "unchanged")).toEqual([]);

      const changed = sound(await synced(themed({ ...TOKENS, primary: "#1d4ed8" })));

      expect(
        changed.files.filter((file) => file.status !== "unchanged").map((file) => file.path),
      ).toEqual([THEME]);
      expect(await read(THEME)).toContain('primary: { main: "#1d4ed8" }');
      expect(await read(THEME)).not.toContain("#0b6e4f");
    }));

  it("is not written for a project that asks for none, and is removed with the key", () =>
    inProject(async ({ synced, read }) => {
      const without = sound(await synced(themed(undefined)));

      expect(without.files.map((file) => file.path)).not.toContain(THEME);
      expect(await read(THEME)).toBeUndefined();

      sound(await synced(themed({})));
      // No tokens is still a theme: the library's own, for an entry that
      // imports one to have.
      expect(await read(THEME)).toContain("export const theme = createTheme({});");

      const removed = sound(await synced(themed(undefined)));

      expect(
        removed.files.filter((file) => file.status === "removed").map((file) => file.path),
      ).toEqual([THEME]);
      expect(await read(THEME)).toBeUndefined();
    }));

  it("changes nothing else a project is written as", () =>
    inProject(async ({ synced }) => {
      const without = sound(await synced(themed(undefined)));
      const withOne = sound(await synced(themed(TOKENS)));

      expect(
        withOne.files.filter((file) => file.status !== "unchanged").map((file) => file.path),
      ).toEqual([THEME]);
      // A migration is listed by the run that writes it, and by no other.
      const generated = (result: RunResult): readonly string[] =>
        result.files.map((file) => file.path).filter((path) => !path.startsWith("migrations/"));

      expect(generated(withOne).filter((path) => path !== THEME)).toEqual(generated(without));
    }));
});

describe("a theme that cannot be written", () => {
  const refused = async (
    change: (config: Config) => Config,
  ): Promise<readonly (readonly [string, string, string])[]> => {
    const found: (readonly [string, string, string])[] = [];

    await inProject(async ({ synced, read }) => {
      const result = await synced(change);

      expect(result.ok).toBe(false);
      expect(result.files).toEqual([]);
      expect(await read(THEME)).toBeUndefined();
      found.push(...said(result, "error"));
    });

    return found;
  };

  it("is refused where there is no module of pages for it to be beside", async () => {
    expect(
      await refused((config) => ({
        ...themed(TOKENS)(config),
        web: { state: "zustand", ui: "mui", list: "page", theme: TOKENS },
      })),
    ).toEqual([
      [
        "project/config-invalid",
        "web.theme",
        '"theme" is written as a module beside the one "app" names (theme.ts, which the app\'s entry imports), and this project has no "app" under "web": set "app" as well, or leave "theme" out.',
      ],
    ]);
  });

  it("is refused for shadcn, in one sentence that says where its colours are set", async () => {
    expect(await refused(themed(TOKENS, {}, "shadcn"))).toEqual([
      [
        "project/config-invalid",
        "web.theme",
        '"theme" is written as a Material UI theme, and "ui" is "shadcn", whose colours and corners are the CSS variables of the app\'s own stylesheet, which formation does not write: leave "theme" out, and set them there.',
      ],
    ]);
  });

  it("is refused where the module of pages is itself named theme", async () => {
    expect(
      (await refused(themed(TOKENS, { app: "src/web/theme.tsx" }))).map(([code, path]) => [
        code,
        path,
      ]),
    ).toEqual([["project/config-invalid", "web.app"]]);
  });

  it("is refused for a token that is not one, a colour that is not one and a corner out of range, each at its own place", async () => {
    expect(
      (await refused(themed({ primary: "teal", radius: 99, mode: "dark", shadow: "soft" }))).map(
        ([code, path]) => [code, path],
      ),
    ).toEqual([
      ["project/config-invalid", "web.theme.shadow"],
      ["project/config-invalid", "web.theme.primary"],
      ["project/config-invalid", "web.theme.radius"],
    ]);
  });
});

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
