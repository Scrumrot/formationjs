import type { FieldNode, FieldShape } from "@formationjs/core";
import { LIST_RANGE_DAYS } from "@formationjs/core";
import { FILTER_MESSAGES } from "@formationjs/resource";
import { DECIMAL_PATTERN, UUID_SPELLING, WHOLE_PATTERN } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { GeneratedListPage, ListPageSource, ViewTarget } from "./pipeline.js";
import { listPageFrom } from "./pipeline.js";

/**
 * A page of records, from what it is made of to its two printed files. What
 * it does in a browser is the golden project's to say, which renders one
 * under every target and presses its buttons. What is pinned here is what the
 * text decides: that the markup is drawn to match what the state can do, in
 * each UI kit, and that the two files agree on the names between them.
 */

const mui: ViewTarget = { stack: { uiLibrary: "mui", uiMajor: 9 } };
const shadcn: ViewTarget = { stack: { uiLibrary: "shadcn" } };

const FAILURES = ["unreachable", "unexpected"];

// Held to the type and not given it: given it, every call but `list` may be
// missing, and a test that hands a page two of them would hand it `undefined`
// for one, which a page's calls do not take.
const calls = {
  list: { name: "list", done: "ok", others: FAILURES },
  create: { name: "create", done: "created", others: ["invalid", ...FAILURES] },
  update: { name: "update", done: "replaced", others: ["invalid", "not_found", ...FAILURES] },
  delete: { name: "remove", done: "removed", others: ["not_found", ...FAILURES] },
} satisfies ListPageSource["client"]["calls"];

const form: NonNullable<ListPageSource["form"]> = {
  component: "VisitForm",
  from: "./VisitForm",
  hook: "useVisitForm",
  valuesFrom: "visitValuesFrom",
  dataType: "VisitData",
};

const source = (
  can: ListPageSource["client"]["calls"] = calls,
  withForm = true,
): ListPageSource => ({
  name: "Visit",
  title: "Visits",
  noun: "visit",
  key: "id",
  client: { from: "./client", type: "VisitClient", record: "VisitWire", calls: can },
  table: { component: "VisitListTable", from: "./VisitListTable" },
  ...(withForm ? { form } : {}),
});

const field = (
  path: readonly string[],
  shape: FieldShape,
  extra: Partial<Omit<FieldNode, "path" | "shape">> = {},
): FieldNode => {
  const name = path[path.length - 1] ?? "";

  return {
    path,
    label: `${name.charAt(0).toUpperCase()}${name.slice(1)}`,
    optional: false,
    nullable: false,
    shape,
    ...extra,
  };
};

const text: FieldShape = { kind: "string" };

/**
 * The routes' own rule for each kind of number and their own words for what
 * breaks one: what a resource hands a page.
 */
const rules: NonNullable<ListPageSource["filter"]>["rules"] = {
  whole: WHOLE_PATTERN,
  decimal: DECIMAL_PATTERN,
  uuid: UUID_SPELLING,
  said: {
    integer: FILTER_MESSAGES.integer,
    number: FILTER_MESSAGES.number,
    day: FILTER_MESSAGES.day,
    uuid: FILTER_MESSAGES.uuid,
  },
};

/** A control of each kind there is: typed, picked, and typed as a number. */
const filter: NonNullable<ListPageSource["filter"]> = {
  type: "VisitFilter",
  from: "./repository",
  fields: [
    { name: "ward", kind: "text", label: "Ward", control: { kind: "text" } },
    {
      name: "urgent",
      kind: "boolean",
      label: "Urgent",
      control: {
        kind: "choice",
        options: [
          { value: "true", label: "Yes" },
          { value: "false", label: "No" },
        ],
      },
    },
    { name: "bed", kind: "integer", label: "Bed", control: { kind: "number" } },
  ],
  rules,
};

/**
 * A record with one of everything a record is made of: a value, a group that
 * is always there and one that may not be, a list of values that may not be
 * there, a list of groups, and two things with no way to be drawn.
 */
const details: NonNullable<ListPageSource["details"]> = {
  record: { type: "VisitWire", from: "./client", wire: true },
  fields: [
    field(["reason"], text),
    field(["patient"], {
      kind: "object",
      fields: [
        field(["patient", "name"], text),
        field(["patient", "phone"], text, { optional: true }),
      ],
    }),
    field(
      ["discharge"],
      {
        kind: "object",
        fields: [field(["discharge", "on"], { kind: "date", time: false, encoding: "iso-string" })],
      },
      { optional: true },
    ),
    field(["allergies"], { kind: "array", of: text }, { optional: true }),
    field(["doses"], {
      kind: "array",
      of: { kind: "object", fields: [field(["doses", "*", "drug"], text)] },
    }),
    field(["pin"], { kind: "string", format: "password" }),
    field(["scans"], { kind: "array", of: { kind: "file", multiple: false } }),
  ],
};

const written = (
  from: ListPageSource = source(),
  target: ViewTarget = mui,
): Readonly<{
  page: GeneratedListPage;
  markup: string;
  state: string;
  /** The component one record is read in, where one was written: the third file. */
  record: string;
  notes: readonly string[];
}> => {
  const outcome = listPageFrom(from, target);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }

  return {
    page: outcome.value,
    markup: outcome.value.files[0]?.content ?? "",
    state: outcome.value.files[1]?.content ?? "",
    record: outcome.value.files[2]?.content ?? "",
    notes: outcome.diagnostics.map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`),
  };
};

describe("a page of records", () => {
  it("is two files: what it looks like, and what it does", () => {
    const { page } = written();

    expect(page.componentName).toBe("VisitListPage");
    expect(page.files.map((file) => file.path)).toEqual([
      "VisitListPage.tsx",
      "useVisitListPage.ts",
    ]);
  });

  it("is one call to its hook and then markup, with nothing decided in between", () => {
    const { markup } = written();

    expect(markup).toContain("const page = useVisitListPage({ client, pageSize, may });");
    expect(markup).not.toContain("useState");
    expect(markup).not.toContain("useEffect");
  });

  it("imports the table, the form and the client's type from where each was written", () => {
    const { markup } = written();

    expect(markup).toContain('import type { VisitClient } from "./client";');
    expect(markup).toContain('import { VisitForm } from "./VisitForm";');
    expect(markup).toContain('import { VisitListTable } from "./VisitListTable";');
    expect(markup).toContain(
      'import { useVisitListPage, type VisitListPageMay } from "./useVisitListPage";',
    );
  });

  it("takes a client, and by default a page of twenty-five and someone who may do anything", () => {
    const { markup } = written();

    expect(markup).toContain("client: VisitClient;");
    expect(markup).toContain("pageSize = 25");
    expect(markup).toContain("may = {}");
  });

  it("hands the table its rows and the callbacks as they are, absent ones included", () => {
    const { markup } = written();

    expect(markup).toContain("rows={page.rows}");
    expect(markup).toContain("onEdit={page.edit}");
    expect(markup).toContain("onRemove={page.remove}");
  });

  it("says in the table's own empty row whether there is nothing or nothing yet", () => {
    expect(written().markup).toContain('page.loading ? "Loading visits..." : "No visits to show."');
  });

  it("gives the form the page's save, a label for what saving does, and a way out", () => {
    const { markup } = written();

    expect(markup).toContain("onSubmit={page.save}");
    expect(markup).toContain(
      'submitLabel={(page.editing.record !== undefined) ? "Save" : "Create"}',
    );
    expect(markup).toContain("onCancel={page.close}");
  });

  it("titles the form's dialog by what it was opened on", () => {
    expect(written().markup).toContain(
      '(page.editing.record !== undefined) ? "Edit visit" : "New visit"',
    );
  });

  it("asks before a removal, in words about the record", () => {
    const { markup } = written();

    expect(markup).toContain("Remove this visit?");
    expect(markup).toContain("It cannot be brought back afterwards.");
    expect(markup).toContain("page.confirmRemove");
  });

  it("says that hiding a button is not what keeps anyone out", () => {
    expect(written().markup).toContain("is not what keeps anyone out");
  });
});

describe("a page whose list can be narrowed", () => {
  const narrowed = written({ ...source(), filter });

  it("says which fields it has a control for", () => {
    expect(narrowed.page.filters).toEqual(["ward", "urgent", "bed"]);
    expect(written().page.filters).toEqual([]);
  });

  it("draws the controls as a form of their own, which asks when it is submitted", () => {
    expect(narrowed.markup).toContain(
      'role="search" aria-label="Narrow the list" direction="row" spacing={2} useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap" }} onSubmit={page.narrow}>',
    );
    // A button that submits, so that Enter in a control and the button do one thing.
    expect(narrowed.markup).toContain('<Button type="submit" variant="outlined"');
  });

  it("binds each control to the handle the state holds for its field", () => {
    expect(narrowed.markup).toContain(
      '<TextField size="small" label="Ward" value={page.narrowing.ward.value} onChange={(event) => page.narrowing.ward.setValue(event.target.value)}',
    );
  });

  it("offers a choice its values by their labels, and a way to say any of them", () => {
    expect(narrowed.markup).toContain('<MenuItem value=""><em>Any</em></MenuItem>');
    expect(narrowed.markup).toContain('<MenuItem value="true">Yes</MenuItem>');
    expect(narrowed.markup).toContain('<MenuItem value="false">No</MenuItem>');
  });

  it("says what is wrong with a number beside it, and asks that of no other control", () => {
    expect(narrowed.markup).toContain(
      "error={page.narrowing.bed.error !== undefined} helperText={page.narrowing.bed.error}",
    );
    expect(narrowed.markup).not.toContain("page.narrowing.ward.error");
    expect(narrowed.markup).not.toContain("page.narrowing.urgent.error");
    // Text, with a numeric keypad: a number input erases what is half typed.
    expect(narrowed.markup).toContain('slotProps={{ htmlInput: { inputMode: "numeric" } }}');
    expect(narrowed.markup).not.toContain('type="number"');
  });

  it("draws the way back to the whole list disabled while there is nothing to clear", () => {
    expect(narrowed.markup).toContain(
      '<Button type="button" disabled={page.showAll === undefined} onClick={page.showAll}',
    );
  });

  it("says that nothing matches where the list was narrowed to nothing, which is other news", () => {
    expect(narrowed.markup).toContain(
      'page.loading ? "Loading visits..." : (page.narrowed ? "No visits match." : "No visits to show.")',
    );
    expect(written().markup).not.toContain("match");
  });

  it("has no controls, and no form for them, where the list cannot be narrowed", () => {
    const plain = [
      written().markup,
      written({ ...source(), filter: { ...filter, fields: [] } }).markup,
    ];

    expect(plain.map((markup) => markup.includes("search") || markup.includes("narrow"))).toEqual([
      false,
      false,
    ]);
  });

  it("is labelled by shadcn through an id built on the page's own, since nothing there labels itself", () => {
    const { markup, page } = written({ ...source(), filter }, shadcn);

    expect(markup).toContain('<FieldLabel htmlFor="visit-list-page-filter-ward">Ward</FieldLabel>');
    expect(markup).toContain('<Input id="visit-list-page-filter-ward"');
    expect(markup).toContain('<SelectTrigger id="visit-list-page-filter-urgent"');
    // Radix keeps "" for "nothing chosen": every record has a value of its own in the menu.
    expect(markup).toContain('<SelectItem value="__any__">Any</SelectItem>');
    expect(markup).toContain(
      'value={(page.narrowing.urgent.value === "") ? "__any__" : page.narrowing.urgent.value}',
    );
    expect(markup).toContain('<FieldError id="visit-list-page-filter-bed-help">');
    expect(page.copyIn).toEqual({
      components: ["alert", "button", "dialog", "field", "input", "select"],
    });
  });
});

/** A range of each kind there is, one of them of a field whose name is not a name. */
const ranges: NonNullable<NonNullable<ListPageSource["filter"]>["ranges"]> = [
  { name: "stay", label: "Stay", kind: "integer", from: "stay.from", to: "stay.to" },
  { name: "weight", label: "Weight", kind: "number", from: "weight.from", to: "weight.to" },
  {
    name: "discharge-on",
    label: "Discharge on",
    kind: "date",
    from: "discharge-on.from",
    to: "discharge-on.to",
  },
  {
    name: "admittedAt",
    label: "Admitted At",
    kind: "instant",
    from: "admittedAt.from",
    to: "admittedAt.to",
  },
];

describe("a page whose list can be narrowed to a range", () => {
  const ranged = written({ ...source(), filter: { ...filter, ranges } });
  /** The same with no field narrowed by a value: ranges and nothing else. */
  const alone = written({ ...source(), filter: { ...filter, fields: [], ranges } });
  const drawn = written({ ...source(), filter: { ...filter, ranges } }, shadcn);
  /** Where each of some pieces of text is first written, to say which comes before which. */
  const placed = (markup: string, pieces: readonly string[]): readonly number[] =>
    pieces.map((piece) => markup.indexOf(piece));
  const ascending = (places: readonly number[]): boolean =>
    places.every((place, at) => place >= 0 && (at === 0 || place > (places[at - 1] ?? -1)));

  it("says which fields it has a pair of controls for", () => {
    expect(ranged.page.ranges).toEqual(["stay", "weight", "discharge-on", "admittedAt"]);
    expect(ranged.page.filters).toEqual(["ward", "urgent", "bed"]);
    expect(written().page.ranges).toEqual([]);
    expect(written({ ...source(), filter }).page.ranges).toEqual([]);
  });

  it("draws the two ends as one group, named for the field", () => {
    expect(ranged.markup).toContain(
      '<Stack role="group" aria-label="Stay" direction="row" spacing={1} useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap", rowGap: 2 }}>',
    );
    // And one more group: three fields and four ranges are more than a row
    // holds, and the ranges are folded away into a group of their own.
    expect(ranged.markup.split('role="group"')).toHaveLength(1 + ranges.length + 1);
    expect(
      ranges.map(({ label }) => ranged.markup.includes(`role="group" aria-label="${label}"`)),
    ).toEqual([true, true, true, true]);
  });

  it("names each end by the field and which end it is, so that it says so outside its group", () => {
    expect(
      [
        "Stay from",
        "Stay to",
        "Weight from",
        "Weight to",
        "Admitted At from",
        "Admitted At to",
      ].map((label) => ranged.markup.split(`label="${label}"`).length - 1),
    ).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it("binds each end to the handle the state holds under that end's own name", () => {
    expect(ranged.markup).toContain(
      '<TextField size="small" label="Stay from" slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "numeric" } }} value={page.narrowing["stay.from"].value} onChange={(event) => page.narrowing["stay.from"].setValue(event.target.value)}',
    );
    expect(ranged.markup).toContain(
      'value={page.narrowing["discharge-on.to"].value} onChange={(event) => page.narrowing["discharge-on.to"].setValue(event.target.value)}',
    );
    // And the state holds one for every end the markup reads.
    expect(
      ranges
        .flatMap(({ from, to }) => [from, to])
        .map((name) =>
          ranged.state.includes(`error: wrongIn(view.narrowing, ${JSON.stringify(name)}),`),
        ),
    ).toEqual(ranges.flatMap(() => [true, true]));
  });

  it("says what is wrong with an end beside it, tied to its box, and marks the box", () => {
    // MUI's helper text is what its input is described by, and `error` what
    // marks the input invalid.
    expect(ranged.markup).toContain(
      'error={page.narrowing["weight.to"].error !== undefined} helperText={page.narrowing["weight.to"].error}',
    );
    expect(ranged.markup.split("helperText={page.narrowing[").length - 1).toBe(8);
  });

  it("takes a number as text, with the keypad for the kind of number it is", () => {
    expect(ranged.markup).toContain(
      'label="Weight from" slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal" } }}',
    );
    expect(ranged.markup).toContain(
      'label="Stay to" slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "numeric" } }}',
    );
    expect(ranged.markup).not.toContain('type="number"');
  });

  it("keeps the label of every end above its box, where it has the width to say which end it is", () => {
    // Resting inside a box this narrow, "Estimated Delivery from" is cut at
    // the box's edge, and the word it loses is the one that tells the two
    // ends apart. A number's as much as a day's.
    expect(ranged.markup.split("inputLabel: { shrink: true }").length - 1).toBe(8);
    // A field's own control is as it was: its label is short, and its box wider.
    expect(ranged.markup).toContain(
      '<TextField size="small" label="Bed" slotProps={{ htmlInput: { inputMode: "numeric" } }}',
    );
  });

  it("lets a pair wrap, and the row of them: two ends side by side are wider than a narrow phone", () => {
    // The pair: its second end goes under its first where both do not fit,
    // and there as far from it as the row's own boxes are from each other
    // (its `spacing`, below). Closer, the second's label is against the first.
    expect(
      ranged.markup.split(
        'useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap", rowGap: 2 }}',
      ),
    ).toHaveLength(1 + ranges.length);
    // The row they are in wraps as the fields' row over it does. Here the
    // ranges are folded away, so there are two rows in the form: the fields
    // with the buttons, and under it the ranges in a group with a name.
    expect(ranged.markup).toContain(
      '<Stack component="form" role="search" aria-label="Narrow the list" spacing={2} onSubmit={page.narrow}>',
    );
    expect(ranged.markup).toContain(
      '<Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap" }}>',
    );
    expect(ranged.markup).toContain(
      '<Stack role="group" aria-label="More filters" direction="row" spacing={2} useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap" }}>',
    );
    // And under shadcn, by the class that says so, on all of them.
    expect(
      drawn.markup.split('className="flex w-full flex-wrap items-start gap-2 sm:w-auto"'),
    ).toHaveLength(1 + ranges.length);
    expect(drawn.markup).toContain(
      '<form role="search" aria-label="Narrow the list" className="flex flex-col gap-3" onSubmit={page.narrow}>',
    );
    expect(drawn.markup).toContain('<div className="flex flex-wrap items-start gap-3">');
    expect(drawn.markup).toContain(
      '<div role="group" aria-label="More filters" className="flex flex-wrap items-start gap-3">',
    );
    // With no more than a row of them the form is the row itself, as it was.
    expect(
      written({
        ...source(),
        filter: { ...filter, fields: filter.fields.slice(0, 2), ranges: ranges.slice(0, 1) },
      }).markup,
    ).toContain(
      '<Stack component="form" role="search" aria-label="Narrow the list" direction="row" spacing={2} useFlexGap sx={{ alignItems: "flex-start", flexWrap: "wrap" }} onSubmit={page.narrow}>',
    );
    expect(
      written(
        {
          ...source(),
          filter: { ...filter, fields: filter.fields.slice(0, 2), ranges: ranges.slice(0, 1) },
        },
        shadcn,
      ).markup,
    ).toContain(
      '<form role="search" aria-label="Narrow the list" className="flex flex-wrap items-start gap-3" onSubmit={page.narrow}>',
    );
  });

  it("takes a day from the browser's own date control, for a day and for a point in time alike", () => {
    expect(ranged.markup).toContain(
      '<TextField size="small" label="Discharge on from" type="date" slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: "0001-01-01", max: "9999-12-31" } }} value={page.narrowing["discharge-on.from"].value}',
    );
    expect(ranged.markup).toContain(
      'label="Admitted At to" type="date" slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: "0001-01-01", max: "9999-12-31" } }}',
    );
    expect(ranged.markup.split('type="date"').length - 1).toBe(4);
    // Told the first day there is to ask about and the last, every one of
    // them: left to itself a browser lets the year run to six digits.
    expect(
      ranged.markup.split(
        `htmlInput: { min: ${JSON.stringify(LIST_RANGE_DAYS.first)}, max: ${JSON.stringify(LIST_RANGE_DAYS.last)} }`,
      ).length - 1,
    ).toBe(4);
    expect(
      drawn.markup.split(`type="date" min="${LIST_RANGE_DAYS.first}" max="${LIST_RANGE_DAYS.last}"`)
        .length - 1,
    ).toBe(4);
    // And the state holds what one comes to hold to the same days, since a
    // limit on a control is advice: its two limits are those days' own.
    expect(ranged.state).toContain(
      `const FIRST_INSTANT = "${LIST_RANGE_DAYS.first}T00:00:00.000Z";`,
    );
    expect(ranged.state).toContain(`const LAST_INSTANT = "${LIST_RANGE_DAYS.last}T23:59:59.999Z";`);
    // Nothing is depended on for it: no picker, and nothing but MUI's own.
    expect(ranged.markup).not.toMatch(/datetime-local|DatePicker|x-date-pickers/);
    expect(ranged.markup.match(/from "[^."][^"]*";/g)).toEqual(['from "@mui/material";']);
  });

  it("draws the fields, the buttons, and under them what a row does not hold, in the one form that asks", () => {
    expect(
      ascending(
        placed(ranged.markup, [
          'role="search"',
          'label="Ward"',
          'label="Bed"',
          '<Button type="submit"',
          "onClick={page.showAll}",
          // The button that draws the rest, last in the row, and then the
          // rest: in the document they follow it, which is where the
          // keyboard goes from it.
          '<Button type="button" aria-expanded={page.more.open} onClick={page.more.toggle}',
          "{page.more.label}",
          "{page.more.open ? (",
          'aria-label="More filters"',
          'aria-label="Stay"',
          'label="Stay from"',
          'label="Stay to"',
          'aria-label="Weight"',
          'aria-label="Discharge on"',
          'aria-label="Admitted At"',
        ]),
      ),
    ).toBe(true);
    // Ranges alone: two of them are a row, and the other two are folded away.
    expect(
      ascending(
        placed(alone.markup, [
          'aria-label="Stay"',
          'aria-label="Weight"',
          '<Button type="submit"',
          "onClick={page.more.toggle}",
          'aria-label="More filters"',
          'aria-label="Discharge on"',
          'aria-label="Admitted At"',
        ]),
      ),
    ).toBe(true);
    // The same under shadcn, where a range's id is made of its place among
    // all the ranges: those folded away count on from the row's.
    expect(
      ascending(
        placed(written({ ...source(), filter: { ...filter, fields: [], ranges } }, shadcn).markup, [
          'id="visit-list-page-range-1-from"',
          'id="visit-list-page-range-2-to"',
          '<Button type="submit"',
          "aria-expanded={page.more.open}",
          'aria-label="More filters"',
          'id="visit-list-page-range-3-from"',
          'id="visit-list-page-range-4-to"',
        ]),
      ),
    ).toBe(true);
    // And the state says which it folded, for whoever draws the page.
    expect(ranged.state).toContain(
      'const FOLDED: readonly Narrowed[] = ["stay.from", "stay.to", "weight.from", "weight.to", "discharge-on.from", "discharge-on.to", "admittedAt.from", "admittedAt.to"];',
    );
    // One form, one way to ask, one way back: nothing of a range's own.
    expect(ranged.markup.split("onSubmit={page.narrow}")).toHaveLength(2);
    expect(ranged.markup.split('<Button type="submit"')).toHaveLength(2);
    expect(ranged.markup.split("page.showAll")).toHaveLength(3);
  });

  it("is a page that narrows where it has ranges and no field: the form, the buttons, and other news of nothing", () => {
    expect(alone.page.filters).toEqual([]);
    expect(alone.markup).toContain('role="search" aria-label="Narrow the list"');
    expect(alone.markup).toContain(
      'page.loading ? "Loading visits..." : (page.narrowed ? "No visits match." : "No visits to show.")',
    );
    expect(alone.markup).toContain(
      "the list, a page of it at a time, narrowed by the controls over it",
    );
    expect(alone.markup).not.toContain('label="Ward"');
  });

  it("is the page it was where there is no range, to the letter", () => {
    const before = written({ ...source(), filter });
    const empty = written({
      ...source(),
      filter: { ...filter, ranges: [] },
    });

    expect([empty.markup, empty.state]).toEqual([before.markup, before.state]);
    expect(before.markup).not.toMatch(/role="group"|type="date"|\.from|\.to\b/);
  });

  it("is drawn by shadcn as a group of two fields, each labelled and described through an id of its own", () => {
    const { markup, page } = drawn;

    expect(markup).toContain(
      '<div role="group" aria-label="Stay" className="flex w-full flex-wrap items-start gap-2 sm:w-auto">',
    );
    expect(markup).toContain(
      '<FieldLabel htmlFor="visit-list-page-range-1-from">Stay from</FieldLabel>',
    );
    expect(markup).toContain(
      '<Input id="visit-list-page-range-1-from" inputMode="numeric" value={page.narrowing["stay.from"].value} aria-invalid={page.narrowing["stay.from"].error !== undefined} aria-describedby={(page.narrowing["stay.from"].error !== undefined) ? "visit-list-page-range-1-from-help" : undefined}',
    );
    expect(markup).toContain('<FieldError id="visit-list-page-range-1-from-help">');
    expect(markup).toContain('<Input id="visit-list-page-range-2-to" inputMode="decimal"');
    expect(markup).toContain(
      '<Input id="visit-list-page-range-3-from" type="date" min="0001-01-01" max="9999-12-31" value={page.narrowing["discharge-on.from"].value}',
    );
    expect(markup).toContain('<Input id="visit-list-page-range-4-to" type="date" min=');
    expect(markup).toContain(
      '<FieldLabel htmlFor="visit-list-page-range-4-to">Admitted At to</FieldLabel>',
    );
    // Its own `Input`, told what type it is: no component more to add.
    expect(page.copyIn).toEqual(written({ ...source(), filter }, shadcn).page.copyIn);
  });

  it("gives every control under shadcn an id no other has, whatever the fields are called", () => {
    // By its place among the ranges: `total`'s least would otherwise share
    // an id with a field called `total-from`.
    const clashing = written(
      {
        ...source(),
        filter: {
          ...filter,
          fields: [
            { name: "total-from", kind: "text", label: "Total from", control: { kind: "text" } },
          ],
          ranges: [
            {
              name: "total",
              label: "Total",
              kind: "integer",
              from: "total.from",
              to: "total.to",
            },
            { name: "total.", label: "Total again", kind: "integer", from: "x", to: "y" },
          ],
        },
      },
      shadcn,
    ).markup;
    const ids = [...clashing.matchAll(/<Input id="([^"]*)"/g)].map((match) => match[1] ?? "");

    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });

  it("asks under either kit with what the same hook holds", () => {
    expect(drawn.state).toBe(ranged.state);
    expect(drawn.markup.split("onSubmit={page.narrow}")).toHaveLength(2);
  });

  it("writes a field's name into the markup as text and as a key, whatever it is", () => {
    const named = written({
      ...source(),
      filter: {
        ...filter,
        fields: [],
        ranges: [
          {
            name: 'said "so"',
            label: 'Said "so" {once}',
            kind: "date",
            from: "at least",
            to: 'no more "than"',
          },
        ],
      },
    });

    expect(named.markup).toContain('value={page.narrowing["at least"].value}');
    expect(named.markup).toContain(
      'page.narrowing["no more \\"than\\""].setValue(event.target.value)',
    );
    expect(named.state).toContain(
      '"at least": (held) => (isDay(held) ? { "at least": held } : {}),',
    );
    // Nothing was put together from the field's name on the way.
    expect(named.markup).not.toMatch(/\.from|\.to\b/);
    expect(named.state).not.toMatch(/\.from|\.to"/);
  });
});

describe("a page whose list can be put in order", () => {
  // What the client's list takes for an order. Given for a table that has a
  // heading to ask for one with, which is the caller's to know.
  const sort: NonNullable<ListPageSource["sort"]> = { type: "VisitSort", from: "./repository" };
  const sorting = written({ ...source(), sort });

  it("says that it does, and that it does not where it was told of no order", () => {
    expect(sorting.page.sorts).toBe(true);
    expect(written().page.sorts).toBe(false);
  });

  it("hands the table what the list is in order of and what a heading calls, as the state holds them", () => {
    expect(sorting.markup).toContain("sort={page.sort} onSort={page.sortBy}");
    expect(sorting.state).toContain("sort: shown(view).sorted,");
    expect(sorting.state).toContain('const sortBy = (by: VisitSort["by"]): void =>');
  });

  it("decides nothing about the order in the markup: no field is named there, and no direction", () => {
    expect(sorting.markup).not.toContain("VisitSort");
    expect(sorting.markup).not.toMatch(/descending|ascending|aria-sort/);
  });

  it("says in its own comment that a heading puts the list in order", () => {
    expect(sorting.markup).toContain(
      "the list, a page of it at a time, put in order by a press of a column's heading",
    );
  });

  it("hands the table nothing about an order, and holds none, where it was told of none", () => {
    const plain = [written(), written({ ...source(), filter, details })];

    expect(plain.map(({ markup, state }) => /sort/i.test(markup) || /sort/i.test(state))).toEqual([
      false,
      false,
    ]);
  });

  it("hands the table the same two under shadcn, which draws its headings its own way", () => {
    const { markup, page } = written({ ...source(), sort }, shadcn);

    expect(markup).toContain("sort={page.sort} onSort={page.sortBy}");
    // The headings are the table's. The page asks for no component more.
    expect(page.copyIn).toEqual(written(source(), shadcn).page.copyIn);
  });

  it("keeps the order where it keeps what the list is narrowed to", () => {
    const { state } = written({ ...source(), filter, sort });

    expect(state).toContain(
      "type Asked = Readonly<{ offset: number; narrowed: Narrowing; sorted: VisitSort | undefined }>;",
    );
    expect(state).toContain('import type { VisitFilter, VisitSort } from "./repository";');
  });
});

describe("a page that opens one record", () => {
  const opening = written({ ...source(), details });

  it("is a third file, named for the entity, and says so", () => {
    expect(opening.page.files.map((file) => file.path)).toEqual([
      "VisitListPage.tsx",
      "useVisitListPage.ts",
      "VisitDetails.tsx",
    ]);
    expect(opening.page.details).toEqual({ componentName: "VisitDetails" });
    expect(written().page.details).toBeUndefined();
  });

  it("hands the table a way to open a row, and draws the row in a dialog named by its title", () => {
    expect(opening.markup).toContain('import { VisitDetails } from "./VisitDetails";');
    // Somebody else's to answer where they asked to: an app with a page for
    // one record sends View there.
    expect(opening.markup).toContain("onView={onView ?? page.view}");
    expect(opening.markup).toContain('aria-labelledby="visit-list-page-details-title"');
    expect(opening.markup).toContain(
      '<DialogTitle id="visit-list-page-details-title">Visit</DialogTitle>',
    );
    // Nothing until a row has been opened, and never a record that is not there.
    expect(opening.markup).toContain(
      "{page.viewing.record !== undefined ? (<VisitDetails record={page.viewing.record} />) : null}",
    );
  });

  it("offers the form from the record only where the resource can be changed", () => {
    expect(opening.markup).toContain(
      "{page.editViewed !== undefined ? (<Button onClick={page.editViewed}>Edit</Button>) : null}",
    );
    expect(
      written({ ...source({ list: calls.list, create: calls.create }), details }).markup,
    ).not.toContain("editViewed");
  });

  it("leaves shutting the dialog to shadcn's own button, which is already called Close", () => {
    const { markup } = written({ ...source(), details }, shadcn);

    expect(markup).toContain("(open) => open ? undefined : page.closeDetails()");
    expect(markup).not.toMatch(/>\s*Close\s*</);
    expect(written({ ...source(), details }).markup).toMatch(/>Close</);
  });

  it("draws no dialog for it, and hands the table nothing, where no record component was written", () => {
    expect(written().markup).not.toContain("onView");
    expect(written().markup).not.toContain("details-title");
  });
});

describe("one record, read on its own", () => {
  const { record, notes } = written({ ...source(), details });

  it("takes the record it draws, typed as the client hands one back", () => {
    expect(record).toContain('import type { VisitWire } from "./client";');
    expect(record).toContain("export const VisitDetails = ({ record }: VisitDetailsProps) => {");
    expect(record).not.toContain("export default");
  });

  it("puts each name beside its value, and says so where a value is not there", () => {
    expect(record).toContain("<dt>Reason</dt>\n<dd>{record.reason}</dd>");
    expect(record).toContain('<dd>{record.patient.phone ?? "Not set"}</dd>');
  });

  it("draws a group under its own name, with nothing between the name and what is in it", () => {
    expect(record).toContain(
      '<Typography variant="subtitle1" component="h3">Patient</Typography>\n<Box component="dl"',
    );
  });

  it("reads into a group that may be absent only where it is there, and says so where it is not", () => {
    expect(record).toContain("{record.discharge !== undefined ? (");
    expect(record).toContain(
      '(<Typography variant="body2" sx={{ color: "text.secondary" }}>Not set</Typography>)}',
    );
  });

  it("writes a date as the table writes it, through a formatter made once", () => {
    expect(record).toContain(
      'const writtenDayFormat = Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });',
    );
    // And text that is no date as it is: `format` throws at one.
    expect(record).toContain(
      "{Number.isNaN(Date.parse(record.discharge.on)) ? record.discharge.on : writtenDayFormat.format(Date.parse(record.discharge.on))}",
    );
  });

  it("draws a list item by item, and one that is absent as one that is empty", () => {
    expect(record).toContain("{(record.allergies ?? []).length === 0 ? (");
    expect(record).toContain("(record.allergies ?? []).map((item, index) =>");
    expect(record).toContain(
      '<Typography key={index} component="li" variant="body2">{item}</Typography>',
    );
    expect(record).toContain(">None</Typography>");
  });

  it("numbers a list of groups, each with its own names and values", () => {
    expect(record).toContain('<Box component="ol"');
    expect(record).toContain("record.doses.map((item, index) =>");
    expect(record).toContain("<dt>Drug</dt>\n<dd>{item.drug}</dd>");
  });

  it("does not show a secret, or what it has no way to draw, and says which in the file and in the run", () => {
    expect(record).not.toContain("record.pin");
    expect(record).not.toContain("record.scans");
    expect(record).toContain("Not shown: pin (a secret), scans (a list of files).");
    expect(notes).toEqual([
      'info: VisitDetails does not show "pin" (a secret).',
      'info: VisitDetails does not show "scans" (a list of files).',
    ]);
  });

  it("is drawn by shadcn as a description list of its own, with nothing of MUI's", () => {
    const drawn = written({ ...source(), details }, shadcn).record;

    expect(drawn).toContain('<dt className="text-muted-foreground">Reason</dt>');
    expect(drawn).toContain('<dd className="whitespace-pre-wrap break-words">{record.reason}</dd>');
    expect(drawn).toContain('<h3 className="text-base font-medium">Patient</h3>');
    expect(drawn).not.toContain("@mui/material");
  });
});

describe("a page for a resource that cannot do everything", () => {
  it("draws no New button and a dialog that only ever edits where there is no create", () => {
    const { markup, page } = written(source({ list: calls.list, update: calls.update }));

    expect(page.can).toEqual({
      create: false,
      edit: true,
      remove: false,
      export: false,
      import: false,
    });
    expect(markup).not.toContain("New visit");
    expect(markup).toContain("Edit visit");
    expect(markup).toContain('submitLabel="Save"');
    expect(markup).not.toContain("onRemove");
    expect(markup).not.toContain("Remove this visit?");
  });

  it("draws no Edit button and a dialog that only ever adds where there is no update", () => {
    const { markup } = written(source({ list: calls.list, create: calls.create }));

    expect(markup).toContain("New visit");
    expect(markup).not.toContain("Edit visit");
    expect(markup).toContain('submitLabel="Create"');
    expect(markup).not.toContain("onEdit");
  });

  it("draws no form at all, and imports none, where it was given none", () => {
    const { markup, page } = written(source(calls, false));

    expect(page.can).toEqual({
      create: false,
      edit: false,
      remove: true,
      export: false,
      import: false,
    });
    expect(markup).not.toContain("VisitForm");
    expect(markup).not.toContain("page.editing");
    expect(markup).toContain("onRemove={page.remove}");
  });

  it("takes no word on who may where there is nothing to withhold", () => {
    const { markup } = written(source({ list: calls.list }, false));

    expect(markup).not.toContain("may");
    expect(markup).toContain("const page = useVisitListPage({ client, pageSize });");
  });
});

describe("a page, in each UI kit", () => {
  it("is drawn by MUI with its own dialogs, each named by its title", () => {
    const { markup, page } = written();

    expect(markup).toContain('from "@mui/material";');
    expect(markup).toContain('aria-labelledby="visit-list-page-editor-title"');
    expect(markup).toContain('<DialogTitle id="visit-list-page-removal-title">');
    // MUI is installed, not copied in: nothing is left for the caller to add.
    expect(page.copyIn).toBeUndefined();
  });

  it("is drawn by shadcn, and says which components the project still has to add", () => {
    const { markup, page } = written(source(), shadcn);

    expect(markup).toContain('from "@/components/ui/dialog";');
    expect(markup).toContain("(open) => open ? undefined : page.close()");
    expect(page.copyIn).toEqual({ components: ["alert", "button", "dialog"] });
  });

  it("opens a form's dialog under shadcn with the focus on it and in no field, and lets it be no taller than the window", () => {
    // Radix puts it in the first field, and a field that is left is one that
    // says what is wrong with it: the form moved down under the first press
    // on anything else, and the press was lost.
    const { markup } = written(source(), shadcn);

    expect(markup.split("onOpenAutoFocus=")).toHaveLength(2);
    expect(markup).toMatch(/onOpenAutoFocus=\{\(event\) => \{ event\.preventDefault\(\);/);
    expect(markup).toContain("max-h-[calc(100dvh-2rem)] overflow-y-auto");
  });

  it("asks shadcn for no dialog where the page has none", () => {
    const { markup, page } = written(source({ list: calls.list }, false), shadcn);

    expect(markup).not.toContain("Dialog");
    expect(page.copyIn).toEqual({ components: ["alert", "button"] });
  });

  it("keeps what it does out of the kit: the hook is the same text under either", () => {
    expect(written(source(), shadcn).state).toBe(written(source(), mui).state);
  });
});

describe("a page whose records point at others", () => {
  const pointing = [
    field(["reason"], text),
    field(["wardId"], { kind: "string", format: "uuid" }, { references: { resource: "Ward" } }),
  ];
  const related: NonNullable<ListPageSource["related"]> = {
    limit: 200,
    fields: [
      {
        field: "wardId",
        key: "string",
        to: { noun: "ward", key: "id", label: "name" },
        picked: true,
        own: false,
      },
    ],
  };
  const read = { name: "read", done: "found", others: ["not_found", ...FAILURES] };
  const linked = {
    ...source({ ...calls, read }),
    details: { record: details.record, fields: pointing },
    record: { key: "uuid" as const, read },
    related,
  };

  it("takes the other resources, and hands them to its table, its record and its form", () => {
    const { page, markup } = written(linked);

    expect(page.related).toBe(true);
    expect(markup).toContain("related?: VisitListPageRelated;");
    expect(markup).toContain("const page = useVisitListPage({ client, pageSize, may, related });");
    expect(markup).toContain("onRemove={page.remove} related={page.related} />");
    expect(markup).toContain(
      "<VisitDetails record={page.viewing.record} related={page.related} />",
    );
    expect(markup).toContain("choices={page.choices} />");
  });

  it("shows the record pointed at by what it is called where it is handed one, and the key where not", () => {
    const { record } = written(linked);

    expect(record).toContain(
      "<dd>{related.wardId !== undefined ? (<VisitDetailsRelated shown={related.wardId(record.wardId)} />) : (<>{record.wardId}</>)}</dd>",
    );
    expect(record).toContain(
      '<Link href={shown.link.href} onClick={shown.link.onClick} underline="hover">',
    );
    expect(written(linked, shadcn).record).toContain(
      '<a href={shown.link.href} onClick={shown.link.onClick} className="underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-current">',
    );
  });

  it("hands its page for one record the other resources too", () => {
    const recordPage = listPageFrom(linked, mui);
    const files = recordPage.kind === "failed" ? [] : recordPage.value.files;
    const drawn = files.find((file) => file.path === "VisitDetailsPage.tsx")?.content ?? "";

    expect(drawn).toContain("related?: VisitDetailsPageRelated;");
    expect(drawn).toContain("<VisitDetails record={page.record} related={page.related} />");
  });

  it("gives the form nothing to pick from where no field it points with is in the form", () => {
    const { markup } = written({
      ...linked,
      related: { ...related, fields: related.fields.map((one) => ({ ...one, picked: false })) },
    });

    expect(markup).not.toContain("choices=");
    expect(markup).toContain("related={page.related}");
  });

  it("is the page as it was where it is handed none", () => {
    const { related: _related, ...alone } = linked;

    expect(written(alone).markup).not.toContain("related");
    expect(written(alone).page.related).toBe(false);
  });
});

describe("a page whose client can ask for the list as a file", () => {
  const exported = {
    call: { name: "listCsv", done: "ok", others: FAILURES },
    filename: "visits.csv",
    plural: "visits",
  };

  it("draws an Export button beside New, in either kit, that calls the hook's export", () => {
    const withExport = { ...source(), exported };

    [mui, shadcn].forEach((target) => {
      const { markup, page, state } = written(withExport, target);

      expect(page.can.export).toBe(true);
      expect(markup).toContain("onClick={page.exportList}");
      expect(markup).toContain("Export");
      // Before New, so that the loud button stays at the end of the row.
      expect(markup.indexOf("page.exportList")).toBeLessThan(markup.indexOf("New visit"));
      expect(state).toContain("client.listCsv(");
    });
  });

  it("draws none where the client cannot", () => {
    [mui, shadcn].forEach((target) => {
      const { markup, state } = written(source(), target);

      expect(markup).not.toContain("exportList");
      expect(state).not.toContain("listCsv");
    });
  });
});

describe("a page whose client can send a file of records", () => {
  const exported = {
    call: { name: "listCsv", done: "ok", others: FAILURES },
    filename: "visits.csv",
    plural: "visits",
  };
  const imported = {
    call: {
      name: "createFromCsv",
      done: "ok",
      others: ["invalid", "malformed", "too_large", ...FAILURES],
    },
    plural: "visits",
    limit: 5 * 1024 * 1024,
  };

  it("draws an Import button after Export and before New, in either kit, with the picker it opens", () => {
    const withBoth = { ...source(), exported, imported };

    [mui, shadcn].forEach((target) => {
      const { markup, page, state } = written(withBoth, target);

      expect(page.can.import).toBe(true);
      expect(markup).toContain("onClick={page.importFile}");
      expect(markup).toContain("disabled={page.importing}");
      expect(markup).toContain('{page.importing ? "Importing..." : "Import"}');
      // The browser's own picker, never drawn, for one CSV file.
      expect(markup).toContain("ref={page.picker}");
      expect(markup).toContain('type="file"');
      expect(markup).toContain('accept=".csv,text/csv"');
      expect(markup).toContain("onChange={page.picked}");
      expect(markup).not.toContain("multiple");
      // Drawn as Export is, between it and New.
      expect(markup.indexOf("page.exportList")).toBeLessThan(markup.indexOf("page.importFile"));
      expect(markup.indexOf("page.importFile")).toBeLessThan(markup.indexOf("New visit"));
      // Withheld, button and picker alike, from whoever may not create.
      expect(markup.match(/page\.importFile !== undefined/g)).toHaveLength(2);
      // What came of it, over the list, with its issues and a way to put it away.
      expect(markup).toContain("page.imported !== undefined");
      expect(markup).toContain("page.imported.said");
      expect(markup).toContain("page.imported.issues.map((issue, at) =>");
      expect(markup).toContain('role={page.imported.stored ? "status" : "alert"}');
      expect(markup).toContain("page.dismissImport");
      expect(state).toContain("client.createFromCsv(file)");
    });
  });

  it("draws the outcome as each kit draws a notice and an error", () => {
    expect(written({ ...source(), imported }, mui).markup).toContain(
      'severity={page.imported.stored ? "success" : "error"}',
    );
    expect(written({ ...source(), imported }, shadcn).markup).toContain(
      'variant={page.imported.stored ? "default" : "destructive"}',
    );
  });

  it("draws none where the page does not create, or the client cannot send one", () => {
    [mui, shadcn].forEach((target) => {
      const noCreate = written(
        { ...source({ list: calls.list, update: calls.update }), exported, imported },
        target,
      );
      const noCall = written({ ...source(), exported }, target);

      [noCreate, noCall].forEach(({ markup, state, page }) => {
        expect(page.can.import).toBe(false);
        expect(markup).not.toMatch(/importFile|picker|imported/);
        expect(state).not.toContain("createFromCsv");
      });
    });
  });
});

describe("a page's heading, with its buttons beside it", () => {
  // Seen in a browser 390 pixels wide: a heading with Export, Import and New
  // beside it is wider than a phone, and the row could not wrap. The last
  // button was cut off and the whole page moved sideways.
  const exported = {
    call: { name: "listCsv", done: "ok", others: FAILURES },
    filename: "visits.csv",
    plural: "visits",
  };
  const imported = {
    call: {
      name: "createFromCsv",
      done: "ok",
      others: ["invalid", "malformed", "too_large", ...FAILURES],
    },
    plural: "visits",
    limit: 5 * 1024 * 1024,
  };
  const withBoth = { ...source(), exported, imported };

  it("lets the row wrap under MUI, and the group of buttons in it, with the row's own gap", () => {
    const { markup } = written(withBoth, mui);
    // The heading and the group: the group goes under the heading.
    const row =
      '<Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>';
    // The buttons: one goes under another where the group is wider than the page.
    const group =
      '<Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: "center", justifyContent: "flex-start", flexWrap: "wrap" }}>';

    expect(markup.split(row)).toHaveLength(2);
    expect(markup.split(group)).toHaveLength(2);
    // The heading is the first thing in the row, and the group comes after it.
    expect(markup.indexOf(row)).toBeLessThan(markup.indexOf('component="h1"'));
    expect(markup.indexOf('component="h1"')).toBeLessThan(markup.indexOf(group));
    // Every button of the three is in the group, so none is left to be cut off.
    ["page.exportList", "page.importFile", "New visit"].forEach((button) =>
      expect(markup.indexOf(group)).toBeLessThan(markup.indexOf(button)),
    );
  });

  it("lets the row wrap under MUI where New is the only button, with no group round it", () => {
    const { markup } = written(source(), mui);

    expect(markup).toContain(
      '<Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>',
    );
    expect(markup).not.toContain('justifyContent: "flex-start"');
  });

  it("lets both wrap under shadcn, whose buttons neither shrink nor break their words", () => {
    const { markup } = written(withBoth, shadcn);

    expect(
      markup.split('className="flex flex-wrap items-center justify-between gap-4"'),
    ).toHaveLength(2);
    expect(markup.split('className="flex flex-wrap items-center gap-2"')).toHaveLength(2);
    // No row of the heading is left that cannot wrap.
    expect(markup).not.toContain('className="flex items-center justify-between gap-4"');
    expect(markup).not.toContain('className="flex items-center gap-2"');
  });

  it("leaves the pager's row as it was, in either kit", () => {
    expect(written(withBoth, mui).markup).toContain(
      '<Stack direction="row" spacing={2} sx={{ alignItems: "center", justifyContent: "flex-end" }}>',
    );
    expect(written(withBoth, shadcn).markup).toContain(
      'className="flex items-center justify-end gap-2"',
    );
  });
});
