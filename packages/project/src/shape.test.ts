import { describe, expect, it } from "vitest";

import type { ProjectConfig } from "./config.js";
import { parseConfig, serializeConfig, withResource } from "./config.js";

// The two parts of a project file that say what an app looks like: `theme`
// under `web`, and `layout` on a resource. Each is a closed set held to its
// rules where the file is read, so what is asserted here is every rule, at
// the place in the file the mistake was written.
//
// What needs the schema (is this name a field) or the stack (is a theme
// written for this library) is asked where the project is generated, and is
// the `project-look-*.test.ts` files' in the CLI.

const parse = (value: unknown) => parseConfig(JSON.stringify(value), "formation.config.json");

const config = (value: unknown): ProjectConfig => {
  const outcome = parse(value);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

const problems = (value: unknown): readonly (readonly [string, string])[] =>
  parse(value).diagnostics.map((diagnostic) => [
    (diagnostic.path ?? []).join("."),
    diagnostic.message,
  ]);

/** Where each thing wrong was said, and that it stopped the file being read. */
const refusedAt = (value: unknown): readonly string[] => {
  const outcome = parse(value);

  expect(outcome.kind).toBe("failed");
  expect(
    outcome.diagnostics.every((diagnostic) => diagnostic.code === "project/config-invalid"),
  ).toBe(true);
  return problems(value).map(([path]) => path);
};

const themed = (theme: unknown) => ({
  web: { ui: "mui", list: "page", app: "src/web/pages.tsx", theme },
  resources: [],
});

const laidOut = (layout: unknown) => ({
  web: { ui: "mui", list: "page" },
  resources: [{ schema: "schemas/task.json", layout }],
});

const EVERY_TOKEN = {
  mode: "system",
  primary: "#0b5fff",
  secondary: "#7A2E8E",
  radius: 10,
  density: "compact",
  font: 'Inter, "Segoe UI", system-ui, sans-serif',
} as const;

describe("the theme, in the config", () => {
  it("reads every token, and a theme of none", () => {
    expect(config(themed(EVERY_TOKEN)).web?.theme).toEqual(EVERY_TOKEN);
    expect(config(themed({})).web?.theme).toEqual({});
    expect(config(themed({ primary: "#abc" })).web?.theme).toEqual({ primary: "#abc" });
    expect(config({ web: { ui: "mui" }, resources: [] }).web).toEqual({ ui: "mui" });
  });

  it("writes it back last under web, with its tokens in one order whatever order they were read in", () => {
    const original = config(
      themed({ font: "Georgia, serif", radius: 0, mode: "dark", primary: "#000000" }),
    );
    const written = serializeConfig(original);

    expect(written).toContain(
      '"app": "src/web/pages.tsx",\n    "theme": {\n      "mode": "dark",\n      "primary": "#000000",\n      "radius": 0,\n      "font": "Georgia, serif"\n    }\n  }',
    );
    expect(config(JSON.parse(written))).toEqual(original);
    // Nothing left out is filled in: a file read and written is the same file.
    expect(serializeConfig(config(JSON.parse(written)))).toBe(written);
  });

  it("keeps it when a resource is added", () => {
    const before = config(themed(EVERY_TOKEN));

    expect(withResource(before, { schema: "schemas/task.json" }).web?.theme).toEqual(EVERY_TOKEN);
  });

  it("refuses a theme that is not a set of tokens, and a token it does not know", () => {
    expect(refusedAt(themed("dark"))).toEqual(["web.theme"]);
    expect(refusedAt(themed(["dark"]))).toEqual(["web.theme"]);
    expect(refusedAt(themed(null))).toEqual(["web.theme"]);
    expect(problems(themed({ mode: "dark", colour: "#fff", palette: {} }))).toEqual([
      [
        "web.theme.colour",
        'Unknown key "colour". Known here: mode, primary, secondary, radius, density, font.',
      ],
      [
        "web.theme.palette",
        'Unknown key "palette". Known here: mode, primary, secondary, radius, density, font.',
      ],
    ]);
  });

  it("refuses a colour that is not one, at the token that holds it", () => {
    expect(problems(themed({ primary: "blue", secondary: "#12345" }))).toEqual([
      [
        "web.theme.primary",
        '"primary" must be a colour as #rgb or #rrggbb, such as "#0b5fff". "blue" is not one.',
      ],
      [
        "web.theme.secondary",
        '"secondary" must be a colour as #rgb or #rrggbb, such as "#0b5fff". "#12345" is not one.',
      ],
    ]);
    // Nothing a stylesheet would take that is not a plain colour: not one
    // with an alpha, not a function, and not a value that ends the rule.
    [
      "#0b5fff80",
      "rgb(0, 0, 0)",
      "#fff; background: url(x)",
      "0b5fff",
      "#ggg",
      "",
      " #fff",
      7,
    ].forEach((primary) => expect(refusedAt(themed({ primary }))).toEqual(["web.theme.primary"]));
  });

  it("refuses a mode, a density and a corner outside what each may be", () => {
    expect(problems(themed({ mode: "auto", density: "dense", radius: 33 }))).toEqual([
      ["web.theme.mode", '"mode" must be one of "light", "dark", "system". "auto" is not.'],
      ["web.theme.radius", '"radius" must be a whole number of pixels from 0 to 32. 33 is not.'],
      ["web.theme.density", '"density" must be one of "comfortable", "compact". "dense" is not.'],
    ]);
    [-1, 1.5, "8", "8px", null, true].forEach((radius) =>
      expect(refusedAt(themed({ radius }))).toEqual(["web.theme.radius"]),
    );
    [0, 32].forEach((radius) => expect(config(themed({ radius })).web?.theme).toEqual({ radius }));
  });

  it("takes a font family as CSS writes one, and nothing that could be more than a family", () => {
    [
      "Inter",
      "system-ui",
      '"Segoe UI", Roboto, sans-serif',
      "'Noto Sans', sans-serif",
      "Ελληνικά",
    ].forEach((font) => expect(config(themed({ font })).web?.theme).toEqual({ font }));
    // A value written into source and into a stylesheet: nothing that ends a
    // declaration, opens a function or a comment, or escapes.
    [
      "Inter; color: red",
      "url(https://example.test/font.woff2)",
      "Inter}",
      "Inter\\",
      "Inter /* x */",
      "Inter\nserif",
      "`Inter`",
      "${font}",
      "",
      ", ,",
      '""',
      12,
    ].forEach((font) => expect(refusedAt(themed({ font }))).toEqual(["web.theme.font"]));
  });
});

describe("a resource's layout, in the config", () => {
  const FULL = {
    form: [
      { title: "Task", columns: 2, fields: ["title", "priority", "notes"], wide: ["notes"] },
      { fields: ["done"] },
    ],
    list: ["title", "priority"],
  } as const;

  it("reads sections and columns, and a layout that says nothing", () => {
    expect(config(laidOut(FULL)).resources[0]?.layout).toEqual(FULL);
    expect(config(laidOut({})).resources[0]?.layout).toEqual({});
    expect(config(laidOut({ form: [] })).resources[0]?.layout).toEqual({ form: [] });
    expect(config(laidOut({ list: ["title"] })).resources[0]?.layout).toEqual({ list: ["title"] });
    [1, 2, 3].forEach((columns) =>
      expect(
        config(laidOut({ form: [{ columns, fields: ["title"] }] })).resources[0]?.layout,
      ).toEqual({ form: [{ columns, fields: ["title"] }] }),
    );
  });

  it("writes it back last on its resource, in one order, and as it was read", () => {
    const original = config({
      resources: [
        {
          layout: {
            list: ["title"],
            form: [{ wide: ["notes"], fields: ["title", "notes"], columns: 3, title: "Task" }],
          },
          key: "id",
          schema: "schemas/task.json",
        },
      ],
    });
    const written = serializeConfig(original);
    const entry = (JSON.parse(written) as { resources: readonly object[] }).resources[0] ?? {};

    expect(Object.keys(entry)).toEqual(["schema", "key", "layout"]);
    expect(JSON.stringify(entry)).toContain(
      '"layout":{"form":[{"title":"Task","columns":3,"fields":["title","notes"],"wide":["notes"]}],"list":["title"]}',
    );
    expect(config(JSON.parse(written))).toEqual(original);
    expect(serializeConfig(config(JSON.parse(written)))).toBe(written);
  });

  it("is kept when its resource is added again, and replaced by one the new entry states", () => {
    const before = config(laidOut(FULL));

    // `formation add` of a schema already there states no layout, and a
    // layout it dropped would be a form that went back to one column.
    expect(withResource(before, { schema: "schemas/task.json", key: "id" }).resources[0]).toEqual({
      schema: "schemas/task.json",
      key: "id",
      layout: FULL,
    });
    expect(
      withResource(before, { schema: "schemas/task.json", layout: { list: ["done"] } }).resources[0]
        ?.layout,
    ).toEqual({ list: ["done"] });
  });

  it("refuses a layout, a form or a section that is not one, and a key it does not know", () => {
    expect(refusedAt(laidOut("two columns"))).toEqual(["resources.0.layout"]);
    expect(refusedAt(laidOut([]))).toEqual(["resources.0.layout"]);
    expect(refusedAt(laidOut({ form: { fields: ["title"] } }))).toEqual([
      "resources.0.layout.form",
    ]);
    expect(refusedAt(laidOut({ form: ["title"] }))).toEqual(["resources.0.layout.form.0"]);
    expect(problems(laidOut({ form: [], table: ["title"], filters: [] }))).toEqual([
      [
        "resources.0.layout.table",
        'Unknown key "table". Known here: form, given, list, details, detailsBlank, under.',
      ],
      [
        "resources.0.layout.filters",
        'Unknown key "filters". Known here: form, given, list, details, detailsBlank, under.',
      ],
    ]);
    expect(problems(laidOut({ form: [{ fields: ["title"], span: 2, x: 0 }] }))).toEqual([
      [
        "resources.0.layout.form.0.span",
        'Unknown key "span". Known here: title, columns, fields, wide.',
      ],
      ["resources.0.layout.form.0.x", 'Unknown key "x". Known here: title, columns, fields, wide.'],
    ]);
  });

  it("takes one of two words for what a blank field is shown as, and nothing else", () => {
    ["show", "hide"].forEach((detailsBlank) =>
      expect(problems(laidOut({ detailsBlank }))).toEqual([]),
    );
    [true, "Hide", ["notes"], null, ""].forEach((detailsBlank) =>
      expect(refusedAt(laidOut({ detailsBlank }))).toEqual(["resources.0.layout.detailsBlank"]),
    );
    expect(problems(laidOut({ detailsBlank: "leave out" }))).toEqual([
      [
        "resources.0.layout.detailsBlank",
        '"detailsBlank" must be one of "show", "hide". "leave out" is not.',
      ],
    ]);
  });

  it("holds a section to one, two or three columns, some fields, and a title that says something", () => {
    [0, 4, 2.5, "2", null].forEach((columns) =>
      expect(refusedAt(laidOut({ form: [{ columns, fields: ["title"] }] }))).toEqual([
        "resources.0.layout.form.0.columns",
      ]),
    );
    expect(problems(laidOut({ form: [{ columns: 4, fields: ["title"] }] }))).toEqual([
      ["resources.0.layout.form.0.columns", '"columns" must be 1, 2 or 3. 4 is not.'],
    ]);
    expect(refusedAt(laidOut({ form: [{ title: "Empty" }] }))).toEqual([
      "resources.0.layout.form.0.fields",
    ]);
    expect(refusedAt(laidOut({ form: [{ fields: [] }] }))).toEqual([
      "resources.0.layout.form.0.fields",
    ]);
    expect(refusedAt(laidOut({ form: [{ fields: "title" }] }))).toEqual([
      "resources.0.layout.form.0.fields",
    ]);
    expect(refusedAt(laidOut({ form: [{ title: "", fields: ["title"] }] }))).toEqual([
      "resources.0.layout.form.0.title",
    ]);
    expect(refusedAt(laidOut({ form: [{ title: 3, fields: ["title"] }] }))).toEqual([
      "resources.0.layout.form.0.title",
    ]);
  });

  it("refuses a name that is not text, each at its own place", () => {
    expect(
      refusedAt(laidOut({ form: [{ fields: ["title", "", 3, { field: "notes", span: 2 }] }] })),
    ).toEqual([
      "resources.0.layout.form.0.fields.1",
      "resources.0.layout.form.0.fields.2",
      "resources.0.layout.form.0.fields.3",
    ]);
    expect(refusedAt(laidOut({ list: ["title", null] }))).toEqual(["resources.0.layout.list.1"]);
    expect(refusedAt(laidOut({ list: [] }))).toEqual(["resources.0.layout.list"]);
    expect(refusedAt(laidOut({ list: "title" }))).toEqual(["resources.0.layout.list"]);
  });

  it("refuses a field named twice: in a section, across sections, and among the columns", () => {
    expect(problems(laidOut({ form: [{ fields: ["title", "notes", "title"] }] }))).toEqual([
      [
        "resources.0.layout.form.0.fields.2",
        '"title" is named twice in "fields". A field is named once.',
      ],
    ]);
    // The second section to name it is the one told, with where the first is.
    expect(
      problems(
        laidOut({
          form: [
            { fields: ["title", "notes"] },
            { fields: ["done"] },
            { fields: ["priority", "notes"] },
          ],
        }),
      ),
    ).toEqual([
      [
        "resources.0.layout.form.2.fields.1",
        '"notes" is already in section 1 of this form. A field is drawn once: take it out of one of them.',
      ],
    ]);
    expect(problems(laidOut({ list: ["title", "done", "title"] }))).toEqual([
      ["resources.0.layout.list.2", '"title" is named twice in "list". A field is named once.'],
    ]);
  });

  it("reads what a form is given and what a record shows, and writes them back in one order", () => {
    const layout = {
      details: ["notes", "title"],
      detailsBlank: "hide",
      list: ["title"],
      given: ["threadId", "questionId"],
      form: [{ fields: ["title", "notes"] }],
    };
    const read = config(laidOut(layout));

    expect(read.resources[0]?.layout).toEqual(layout);
    expect(
      Object.keys(
        (JSON.parse(serializeConfig(read)) as { resources: readonly { layout: object }[] })
          .resources[0]?.layout ?? {},
      ),
    ).toEqual(["form", "given", "list", "details", "detailsBlank"]);
  });

  it("reads the lists under a record, and writes them back in one order", () => {
    const layout = {
      under: [
        { by: "taskId", list: "notes" },
        { as: "stream", by: "taskId", list: "talk" },
      ],
      given: ["ownerId"],
    };
    const read = config(laidOut(layout));

    expect(read.resources[0]?.layout).toEqual(layout);
    expect(JSON.stringify(JSON.parse(serializeConfig(read)))).toContain(
      '"layout":{"given":["ownerId"],"under":[{"list":"notes","by":"taskId"},{"list":"talk","by":"taskId","as":"stream"}]}',
    );
  });

  it("holds each list under a record to a resource and a field, and a resource to one of them", () => {
    const AT = "resources.0.layout.under";
    const one = { list: "notes", by: "taskId" };

    expect(refusedAt(laidOut({ under: one }))).toEqual([AT]);
    expect(refusedAt(laidOut({ under: [] }))).toEqual([AT]);
    expect(refusedAt(laidOut({ under: ["notes"] }))).toEqual([`${AT}.0`]);
    expect(refusedAt(laidOut({ under: [one, { list: "files" }] }))).toEqual([`${AT}.1.by`]);
    expect(refusedAt(laidOut({ under: [{ list: "", by: 3 }] }))).toEqual([
      `${AT}.0.list`,
      `${AT}.0.by`,
    ]);
    expect(problems(laidOut({ under: [{ ...one, as: "chat" }] }))).toEqual([
      [`${AT}.0.as`, expect.stringMatching(/^"as" .*"list".*"stream"/)],
    ]);
    expect(problems(laidOut({ under: [{ ...one, under: "x" }] }))).toEqual([
      [`${AT}.0.under`, 'Unknown key "under". Known here: list, by, as.'],
    ]);
    expect(problems(laidOut({ under: [one, { list: "notes", by: "otherId" }] }))).toEqual([
      [
        `${AT}.1.list`,
        '"notes" is already listed under this record. A resource is listed there once, by one field.',
      ],
    ]);
  });

  it("holds both to a list of names, each once, and at least one", () => {
    ["given", "details"].forEach((key) => {
      expect(refusedAt(laidOut({ [key]: "title" }))).toEqual([`resources.0.layout.${key}`]);
      expect(refusedAt(laidOut({ [key]: [] }))).toEqual([`resources.0.layout.${key}`]);
      expect(refusedAt(laidOut({ [key]: ["title", 3] }))).toEqual([`resources.0.layout.${key}.1`]);
      expect(problems(laidOut({ [key]: ["title", "title"] }))).toEqual([
        [
          `resources.0.layout.${key}.1`,
          `"title" is named twice in "${key}". A field is named once.`,
        ],
      ]);
    });
  });

  it("refuses a given field in a section, at the section, and lets the other lists name it", () => {
    expect(
      problems(
        laidOut({
          form: [{ fields: ["title"] }, { fields: ["notes", "threadId"] }],
          given: ["threadId"],
        }),
      ),
    ).toEqual([
      [
        "resources.0.layout.form.1.fields.1",
        '"threadId" is in "given", so the form has no control for it to place. Take it out of this section, or take it out of "given" to have it asked for.',
      ],
    ]);

    // One with nothing else in it: taking the name out would leave a section
    // that names no field, which is refused in its turn.
    expect(
      problems(
        laidOut({
          form: [{ fields: ["title"] }, { fields: ["threadId", "questionId"] }],
          given: ["threadId", "questionId"],
        }),
      ),
    ).toEqual(
      ["threadId", "questionId"].map((name, at) => [
        `resources.0.layout.form.1.fields.${String(at)}`,
        `"${name}" is in "given", so the form has no control for it to place. Take this section out, or take it out of "given" to have it asked for.`,
      ]),
    );

    const elsewhere = { given: ["threadId"], list: ["threadId"], details: ["threadId"] };

    expect(config(laidOut(elsewhere)).resources[0]?.layout).toEqual(elsewhere);
  });

  it('holds "wide" to the fields of its own section', () => {
    expect(
      problems(
        laidOut({
          form: [
            { columns: 2, fields: ["title", "notes"], wide: ["notes", "done"] },
            { fields: ["done"] },
          ],
        }),
      ),
    ).toEqual([
      [
        "resources.0.layout.form.0.wide.1",
        '"wide" names "done", which is not among this section\'s "fields". It says which of those take a whole row.',
      ],
    ]);
    expect(refusedAt(laidOut({ form: [{ fields: ["title"], wide: "title" }] }))).toEqual([
      "resources.0.layout.form.0.wide",
    ]);
    expect(refusedAt(laidOut({ form: [{ fields: ["title"], wide: ["title", "title"] }] }))).toEqual(
      ["resources.0.layout.form.0.wide.1"],
    );
    // None is not a mistake: a tool that writes the key always may.
    expect(
      config(laidOut({ form: [{ fields: ["title"], wide: [] }] })).resources[0]?.layout,
    ).toEqual({ form: [{ fields: ["title"], wide: [] }] });
  });

  it("says everything wrong with a layout in one reading", () => {
    expect(
      refusedAt(
        laidOut({
          form: [{ columns: 5, fields: ["title"], wide: ["notes"] }, { fields: ["title"] }],
          list: ["title", "title"],
          grid: true,
        }),
      ),
    ).toEqual([
      "resources.0.layout.grid",
      "resources.0.layout.form.0.columns",
      "resources.0.layout.form.0.wide.0",
      "resources.0.layout.list.1",
    ]);
  });
});
