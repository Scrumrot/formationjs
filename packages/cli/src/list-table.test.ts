import type { FieldNode, FieldShape, ListTableInput } from "@formationjs/core";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { GeneratedListTable, ViewTarget } from "./pipeline.js";
import { listTableFrom } from "./pipeline.js";

/**
 * A table of records, from a field model to the printed file. What it looks
 * like in a browser is the golden project's to say (it renders one under every
 * target); what is pinned here is what the text of the file decides: which
 * fields are columns, how each value becomes a line of text, and what is left
 * out and said to be.
 */

const mui: ViewTarget = { stack: { uiLibrary: "mui", uiMajor: 9 } };
const shadcn: ViewTarget = { stack: { uiLibrary: "shadcn" } };

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Omit<FieldNode, "path" | "shape">> = {},
): FieldNode => ({
  path: [name],
  label: `${name.charAt(0).toUpperCase()}${name.slice(1)}`,
  optional: false,
  nullable: false,
  shape,
  ...extra,
});

const text: FieldShape = { kind: "string" };

const input = (fields: readonly FieldNode[], wire = true): ListTableInput => ({
  name: "Visit",
  label: "Visits",
  fields,
  key: "id",
  record: { type: "VisitWire", from: "./client", wire },
});

const written = (
  fields: readonly FieldNode[],
  target: ViewTarget = mui,
  wire = true,
): Readonly<{ table: GeneratedListTable; content: string; notes: readonly string[] }> => {
  const outcome = listTableFrom(input(fields, wire), target);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }

  return {
    table: outcome.value,
    content: outcome.value.file.content,
    notes: outcome.diagnostics.map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`),
  };
};

/** What the compiler makes of the text as a file on its own: its syntax, not its types. */
const syntaxErrors = (source: string): readonly string[] =>
  (
    ts.transpileModule(source, {
      fileName: "table.tsx",
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.Preserve,
      },
    }).diagnostics ?? []
  ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

describe("a table of records", () => {
  it("is one file, named for the entity, with rows typed as the caller says", () => {
    const { table, content } = written([field("reason", text)]);

    expect(table.componentName).toBe("VisitListTable");
    expect(table.file.path).toBe("VisitListTable.tsx");
    expect(content).toContain('import type { VisitWire } from "./client";');
    expect(content).toContain("rows: readonly VisitWire[];");
    expect(content).toContain("export const VisitListTable = (");
    // Named exports only, here as everywhere.
    expect(content).not.toContain("export default");
  });

  it("gives each field a heading and a cell, and keys a row by the record's key", () => {
    const { content } = written([field("reason", text), field("room", text)]);

    // A heading is kept on one line. A record's own cells are not: see below.
    expect(content).toContain('<TableCell sx={{ whiteSpace: "nowrap" }}>Reason</TableCell>');
    expect(content).toContain("<TableCell>{row.reason}</TableCell>");
    expect(content).toContain("<TableCell>{row.room}</TableCell>");
    expect(content).toContain("<TableRow key={row.id}>");
  });

  it("sets a number to the end of its cell, heading and value alike", () => {
    const count = field("minutes", { kind: "number", integer: true });

    expect(written([count]).content).toContain(
      '<TableCell align="right" sx={{ whiteSpace: "nowrap" }}>Minutes</TableCell>',
    );
    expect(written([count]).content).toContain(
      '<TableCell align="right">{row.minutes}</TableCell>',
    );
    expect(written([count], shadcn).content).toContain(
      '<TableHead className="text-right">Minutes</TableHead>',
    );
  });

  it("lets words wrap under shadcn, whose cell keeps them on one line, and keeps a paragraph from being squeezed", () => {
    const { content } = written(
      [
        field("room", text),
        field("notes", { kind: "string", format: "multiline" }),
        field("minutes", { kind: "number", integer: true }),
      ],
      shadcn,
    );

    expect(content).toContain('<TableCell className="whitespace-normal">{row.room}</TableCell>');
    expect(content).toContain(
      '<TableCell className="min-w-48 whitespace-normal">{row.notes}</TableCell>',
    );
    expect(content).toContain('<TableCell className="text-right">{row.minutes}</TableCell>');
  });

  it("keeps a paragraph from being squeezed under MUI too, whose cell wraps as it is and so is told nothing else", () => {
    const { content } = written([
      field("room", text),
      field("notes", { kind: "string", format: "multiline" }),
      field("minutes", { kind: "number", integer: true }),
    ]);

    // As wide as the other kit holds it: seen on a phone at 97 pixels, a message two words a line.
    expect(content).toContain("<TableCell sx={{ minWidth: 192 }}>{row.notes}</TableCell>");
    expect(content).toContain("<TableCell>{row.room}</TableCell>");
    expect(content).toContain('<TableCell align="right">{row.minutes}</TableCell>');
  });

  it("holds a row's buttons, and their heading, at the end of what can be seen, on a surface nothing shows through", () => {
    const held =
      /<TableCell align="right" sx=\{\{ whiteSpace: \{ xs: "normal", sm: "nowrap" \}, position: "sticky", right: "-1px", bgcolor: "background\.default" \}\}>\s*(Actions|\{onView)/g;
    const { content } = written([field("room", text)]);

    expect([...content.matchAll(held)].map(([, what]) => what)).toEqual(["Actions", "{onView"]);
    // And no other column, which would lie over the ones beside it.
    expect(content.split("sticky")).toHaveLength(3);

    const kit = written([field("room", text)], shadcn).content;

    expect(kit).toContain(
      '<TableHead className="sticky -right-px bg-background text-right">Actions</TableHead>',
    );
    // The kit tints a row under the pointer, and a surface covers the tint,
    // so the cell lays the same one over its own.
    expect(kit).toContain('<TableRow key={row.id} className="group/row">');
    expect(kit).toMatch(
      /<TableCell className="sticky -right-px bg-background text-right before:absolute before:inset-0 before:-z-10 before:transition-colors group-hover\/row:before:bg-muted\/50"><div className="flex flex-wrap justify-end gap-2 sm:flex-nowrap">/,
    );
    expect(kit.split("sticky")).toHaveLength(3);
  });

  it("shows nothing for a value that is not there, and never the word undefined", () => {
    const { content } = written([
      field("room", text, { optional: true }),
      field("minutes", { kind: "number", integer: true }, { nullable: true }),
      field("billed", { kind: "boolean" }, { optional: true, nullable: true }),
    ]);

    expect(content).toContain('{row.room ?? ""}');
    // Not `||`: a visit of 0 minutes is a 0, not a blank.
    expect(content).toContain('{row.minutes ?? ""}');
    // As printed, before the formatter drops the brackets it does not need.
    expect(content).toContain('((row.billed === undefined) || (row.billed === null)) ? ""');
  });

  it("reads yes or no for a boolean", () => {
    expect(written([field("billed", { kind: "boolean" })]).content).toContain(
      '{row.billed ? "Yes" : "No"}',
    );
  });

  it("shows a choice by its label, and a value the schema no longer lists as it is stored", () => {
    const { content } = written([
      field("kind", {
        kind: "enum",
        options: [
          { value: "new", label: "New patient" },
          { value: "follow", label: "Follow-up" },
        ],
      }),
    ]);

    expect(content).toContain('row.kind === "new"');
    expect(content).toContain('"New patient"');
    expect(content).toContain('"Follow-up"');
    expect(content).toContain("String(row.kind)");
  });

  it("looks nothing up for a choice whose labels are its values", () => {
    const { content } = written([
      field("kind", {
        kind: "enum",
        options: [
          { value: "new", label: "new" },
          { value: "follow", label: "follow" },
        ],
      }),
    ]);

    expect(content).toContain("{String(row.kind)}");
    expect(content).not.toContain('row.kind === "new"');
  });

  describe("dates", () => {
    const moment = field("startedAt", { kind: "date", time: true, encoding: "date-object" });
    const day = field("due", { kind: "date", time: false, encoding: "iso-string" });
    const dayObject = field("seen", { kind: "date", time: false, encoding: "date-object" });

    it("reads a date that came over the wire as text, whatever the schema's own type for it", () => {
      const { content } = written([moment]);

      expect(content).toContain("momentFormat.format(Date.parse(row.startedAt))");
      expect(content).toContain('timeStyle: "short"');
    });

    it("takes a Date as it is when the rows never left the process", () => {
      expect(written([moment], mui, false).content).toContain("momentFormat.format(row.startedAt)");
    });

    it("shows a calendar date kept as text in UTC, where it is the day that was written", () => {
      // "2026-03-01" is parsed as midnight UTC. Shown in the reader's own zone
      // it would be 28 February for everyone west of Greenwich.
      const { content } = written([day]);

      expect(content).toContain("writtenDayFormat.format(Date.parse(row.due))");
      expect(content).toContain('timeZone: "UTC"');
    });

    it("makes only the formatters its columns use", () => {
      const { content } = written([dayObject], mui, false);

      expect(content).toContain("const dayFormat = Intl.DateTimeFormat(");
      expect(content).not.toContain("momentFormat");
      expect(content).not.toContain("writtenDayFormat");
      // `Intl.DateTimeFormat` is callable; nothing here is constructed.
      expect(content).not.toContain("new ");
    });

    it("makes none when there is no date", () => {
      expect(written([field("reason", text)]).content).not.toContain("Intl.");
    });
  });

  describe("a group", () => {
    const patient = (extra: Partial<FieldNode> = {}): FieldNode =>
      field(
        "patient",
        {
          kind: "object",
          fields: [
            { ...field("name", text), path: ["patient", "name"], label: "Full name" },
            { ...field("mrn", text), path: ["patient", "mrn"], label: "MRN" },
            {
              ...field("allergies", { kind: "array", of: text }),
              path: ["patient", "allergies"],
            },
          ],
        },
        extra,
      );

    it("that is always there is flattened one level, its headings read under its own", () => {
      const { content, notes } = written([patient()]);

      expect(content).toContain(
        '<TableCell sx={{ whiteSpace: "nowrap" }}>Patient full name</TableCell>',
      );
      // An initialism is not lowered into a word it is not.
      expect(content).toContain('<TableCell sx={{ whiteSpace: "nowrap" }}>Patient MRN</TableCell>');
      expect(content).toContain("{row.patient.name}");
      expect(notes).toEqual([
        'info: VisitListTable has no column for "patient.allergies" (a list): a cell shows one line of text.',
      ]);
    });

    it("that may be absent is left out whole, and said to be", () => {
      const { content, notes } = written([patient({ optional: true })]);

      expect(content).not.toContain("row.patient");
      expect(notes).toEqual([
        'info: VisitListTable has no column for "patient" (a group that may be absent): a cell shows one line of text.',
      ]);
    });
  });

  it("never shows a password", () => {
    const { content, notes } = written([
      field("reason", text),
      field("pin", { kind: "string", format: "password" }),
    ]);

    expect(content).not.toContain("row.pin");
    expect(content).not.toContain(">Pin<");
    expect(notes).toEqual([
      'info: VisitListTable has no column for "pin" (a secret): a cell shows one line of text.',
    ]);
  });

  it("says in its own comment what it leaves out, for whoever reads the file and not the run", () => {
    const { content } = written([
      field("reason", text),
      field("codes", { kind: "array", of: text }),
      field("extra", { kind: "unsupported", reason: "a map with no fixed properties" }),
    ]);

    expect(content).toContain(
      "Not shown, having no single line of text to show: codes (a list), extra (a map with no fixed properties).",
    );
  });

  describe("a key the service makes", () => {
    const made = field("id", { kind: "string", format: "uuid" }, { readOnly: true });
    const headings = (content: string): readonly string[] =>
      [
        ...content.matchAll(/<TableCell sx=\{\{ whiteSpace: "nowrap" \}\}>([^<]+)<\/TableCell>/g),
      ].map((found) => found[1] ?? "");

    it("has no column: nobody reads a UUID, and it was the widest column of every list", () => {
      const { content } = written([made, field("reason", text)]);

      expect(headings(content)).toEqual(["Reason"]);
      expect(content).not.toContain("<TableCell>{row.id}</TableCell>");
      // The row is still keyed by it, and its buttons still say which record they are for.
      expect(content).toContain("<TableRow key={row.id}>");
      expect(content).toContain("aria-label={`View ${row.id}`}");
    });

    it("is said in the table's own comment, with how to have the column", () => {
      const { content } = written([made, field("reason", text)]);

      expect(content).toContain(
        'Not shown: id, the key the service makes. Name it in the resource\'s "layout" (under "list") to have a column for it.',
      );
    });

    it("has its column where a layout names it", () => {
      const outcome = listTableFrom(
        { ...input([made, field("reason", text)]), columns: ["id", "reason"] },
        mui,
      );
      const content = outcome.kind === "failed" ? "" : outcome.value.file.content;

      expect(headings(content)).toEqual(["Id", "Reason"]);
    });

    it("keeps its column where it is all a row has to show", () => {
      expect(headings(written([made]).content)).toEqual(["Id"]);
      expect(
        headings(written([made, field("codes", { kind: "array", of: text })]).content),
      ).toEqual(["Id"]);
    });

    it.each([
      ["a client writes", field("id", { kind: "string", format: "uuid" })],
      [
        "is a number a person reads",
        field("id", { kind: "number", integer: true }, { readOnly: true }),
      ],
      ["is a word and no UUID", field("id", text, { readOnly: true })],
    ])("is not one that %s, which keeps its column", (_, key) => {
      const { content } = written([key, field("reason", text)]);

      // By the heading's text and the cell, since a number's are set to the end
      // of theirs and are written another way.
      expect(content).toContain(">Id</TableCell>");
      expect(content).toContain("{row.id}</TableCell>");
      expect(content).not.toContain("Not shown: id");
    });

    it("is the record's key and no other field: a UUID beside it keeps its column", () => {
      const other = field("batch", { kind: "string", format: "uuid" }, { readOnly: true });

      expect(headings(written([made, other, field("reason", text)]).content)).toEqual([
        "Batch",
        "Reason",
      ]);
    });
  });

  it("reaches a property JavaScript cannot write after a dot", () => {
    const { content } = written([
      { ...field("unit-price", { kind: "number", integer: false }), label: "Unit price" },
    ]);

    expect(content).toContain('{row["unit-price"]}');
  });

  describe("its buttons", () => {
    it("are drawn only for a caller who was handed something to call", () => {
      const { content } = written([field("reason", text)]);

      expect(content).toContain("onView?: ((record: VisitWire) => void) | undefined;");
      expect(content).toContain("onEdit?: ((record: VisitWire) => void) | undefined;");
      expect(content).toContain("onRemove?: ((record: VisitWire) => void) | undefined;");
      // The column itself, heading and cell, and then each button in it.
      expect(
        content.split(
          "((onView !== undefined) || (onEdit !== undefined)) || (onRemove !== undefined)",
        ).length,
      ).toBe(3);
      expect(content).toContain("onClick={() => onView(row)}");
      expect(content).toContain("onClick={() => onEdit(row)}");
      expect(content).toContain("onClick={() => onRemove(row)}");
    });

    it("say which record they are for, to whoever cannot see which row they are in", () => {
      const { content } = written([field("reason", text)]);

      expect(content).toContain("aria-label={`View ${row.id}`}");
      expect(content).toContain("aria-label={`Edit ${row.id}`}");
      expect(content).toContain("aria-label={`Remove ${row.id}`}");
    });

    it("do not submit a form the table happens to be inside (shadcn's Button is a plain button)", () => {
      expect(written([field("reason", text)], shadcn).content).toContain('type="button"');
    });
  });

  describe("its headings, where the list can be put in order", () => {
    // What a client's list takes for an order, and the fields it can name:
    // some of this table's columns, and one field it has no column for.
    const sort: NonNullable<ListTableInput["sort"]> = {
      type: "VisitSort",
      from: "./repository",
      fields: ["id", "reason", "minutes"],
    };
    const fields = [
      field("reason", text),
      field("minutes", { kind: "number", integer: true }),
      field("room", text),
    ];
    const sorted = (
      target: ViewTarget = mui,
      shown: readonly FieldNode[] = fields,
      by: NonNullable<ListTableInput["sort"]> = sort,
    ): Readonly<{ table: GeneratedListTable; content: string }> => {
      const outcome = listTableFrom({ ...input(shown), sort: by }, target);

      if (outcome.kind === "failed") {
        throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
      }

      return { table: outcome.value, content: outcome.value.file.content };
    };

    it("says which of its columns sort, in the order of the columns", () => {
      // Not `id`, which the list is sorted by and the table has no column
      // for, and not `room`, which has a column and no order the routes keep.
      expect(sorted().table.sorts).toEqual(["reason", "minutes"]);
      expect(written(fields).table.sorts).toEqual([]);
    });

    it("takes what the rows are in order of and something to call, typed by the client's own sort", () => {
      const { content } = sorted();

      expect(content).toContain('import type { VisitSort } from "./repository";');
      expect(content).toContain("sort?: VisitSort | undefined;");
      // The client's own `by`: a heading for a field the routes stop sorting
      // by is then a file that stops compiling.
      expect(content).toContain('onSort?: ((by: VisitSort["by"]) => void) | undefined;');
    });

    it("reads the order once, before the markup, for every heading to compare itself with", () => {
      const { content } = sorted();

      expect(content).toContain("const sortedBy = (sort !== undefined) ? sort.by : undefined;");
      // Left out, `descending` is from the smallest, as the routes read it.
      expect(content).toContain(
        "const sortedDescending = (sort !== undefined) && (sort.descending === true);",
      );
      expect(content).toContain(
        'const sortedDirection = sortedDescending ? "descending" : "ascending";',
      );
    });

    it("is drawn by MUI as its own sorting heading: a label that is a button, in a cell that says the direction", () => {
      const { content } = sorted();

      expect(content).toContain(
        '<TableCell sx={{ whiteSpace: "nowrap" }} sortDirection={(sortedBy === "reason") && (sortedDescending ? "desc" : "asc")} aria-sort={(sortedBy === "reason") ? sortedDirection : "none"}>',
      );
      expect(content).toContain(
        '<TableSortLabel active={sortedBy === "reason"} direction={((sortedBy === "reason") && sortedDescending) ? "desc" : "asc"} onClick={() => onSort("reason")}>Reason</TableSortLabel>',
      );
      expect(content).toContain('TableSortLabel } from "@mui/material";');
    });

    it("says `none` on a heading that sorts and is not the sort, which MUI's own word leaves unsaid", () => {
      const { content } = sorted();

      // `sortDirection={false}` writes no `aria-sort` at all. The attribute
      // beside it is what says a heading could sort and does not.
      expect(content.split('? sortedDirection : "none"}')).toHaveLength(3);
      expect(content.split("sortDirection={")).toHaveLength(3);
    });

    it("is drawn by shadcn as a button in the heading's cell, with an arrow a screen reader is not read", () => {
      const { content, table } = sorted(shadcn);

      expect(content).toContain(
        '<TableHead aria-sort={(sortedBy === "reason") ? sortedDirection : "none"}><Button type="button" variant="ghost" size="sm" className="-ml-3" onClick={() => onSort("reason")}>Reason',
      );
      // The direction is said by `aria-sort`. The arrow says it again for the
      // eye, and is a character: an icon would be a package to install.
      expect(content).toContain(
        '<span aria-hidden="true">{(sortedBy === "reason") ? (sortedDescending ? "↓" : "↑") : "↕"}</span></Button></TableHead>',
      );
      expect(content).not.toContain("lucide");
      // Nothing more to add than a table already asks for.
      expect(table.copyIn).toEqual({ components: ["button", "table"] });
    });

    it("keeps a number's heading at the end of its cell, where its values are", () => {
      expect(sorted().content).toContain(
        '<TableCell align="right" sx={{ whiteSpace: "nowrap" }} sortDirection={(sortedBy === "minutes")',
      );
      expect(sorted(shadcn).content).toContain(
        '<TableHead className="text-right" aria-sort={(sortedBy === "minutes") ? sortedDirection : "none"}><Button type="button" variant="ghost" size="sm" className="-mr-3"',
      );
    });

    it("is the plain heading for a caller who handed it nothing to sort with", () => {
      const { content } = sorted();

      // The other arm of each: the heading as it is without, and no button.
      expect(content).toContain(
        ') : (<TableCell sx={{ whiteSpace: "nowrap" }}>Reason</TableCell>)}',
      );
      expect(content).toContain(
        ') : (<TableCell align="right" sx={{ whiteSpace: "nowrap" }}>Minutes</TableCell>)}',
      );
      expect(sorted(shadcn).content).toContain(") : (<TableHead>Reason</TableHead>)}");
      // One test for each heading that sorts, and it is whether there is a callback.
      expect(content.split("{onSort !== undefined ? (")).toHaveLength(3);
    });

    it("leaves alone the heading of a column the list is not sorted by", () => {
      const [mine, theirs] = [sorted().content, sorted(shadcn).content];

      expect(mine).toContain('\n<TableCell sx={{ whiteSpace: "nowrap" }}>Room</TableCell>\n');
      expect(mine).not.toContain('"room"');
      expect(theirs).toContain("\n<TableHead>Room</TableHead>\n");
      expect(theirs).not.toContain('"room"');
    });

    it("does not sort by a column reached into a group, whatever its last name is", () => {
      const patient = field("patient", {
        kind: "object",
        fields: [{ ...field("reason", text), path: ["patient", "reason"], label: "Reason" }],
      });
      const { content, table } = sorted(mui, [patient, field("room", text)]);

      // `patient.reason` is not the field `reason` the list is sorted by.
      expect(content).toContain("{row.patient.reason}");
      expect(table.sorts).toEqual([]);
      expect(content).not.toContain("onSort");
    });

    it("is the table it is without, to the letter, where none of its columns sorts", () => {
      const unsortable = [field("room", text), field("codes", { kind: "array", of: text })];

      expect([mui, shadcn].map((target) => sorted(target, unsortable).content)).toEqual(
        [mui, shadcn].map((target) => written(unsortable, target).content),
      );
      expect(sorted(mui, fields, { ...sort, fields: [] }).content).toBe(written(fields).content);
      expect(written(fields).content).not.toMatch(/sort/i);
    });

    it("writes a field's name as the text it is, whatever the schema called it", () => {
      const awkward = [
        { ...field("unit-price", { kind: "number", integer: false }), label: "Unit price" },
        { ...field('say "so"', text), label: "Said" },
        { ...field("naïve", text), label: "Naïve" },
        // What would end a string, an expression or a tag if it were pasted in.
        { ...field("a`${b}</th>", text), label: "Odd" },
      ];
      const names = awkward.map((entry) => entry.path[0] ?? "");
      const drawn = [mui, shadcn].map((target) =>
        sorted(target, awkward, { ...sort, fields: names }),
      );

      expect(drawn.map(({ table }) => table.sorts)).toEqual([names, names]);
      drawn.forEach(({ content }) => {
        names.forEach((name) => {
          expect(content).toContain(`onSort(${JSON.stringify(name)})`);
          expect(content).toContain(`sortedBy === ${JSON.stringify(name)}`);
        });
        // Read by the compiler as the file it was meant to be.
        expect(syntaxErrors(content)).toEqual([]);
      });
    });
  });

  it("keeps its headings when there is nothing to list, with a line that spans them", () => {
    const { content } = written([field("reason", text), field("room", text)]);

    expect(content).toContain('emptyLabel = "No visits to show."');
    expect(content).toContain("rows.length === 0");
    // Two columns and the buttons'.
    expect(content).toContain("<TableCell colSpan={3}>{emptyLabel}</TableCell>");
  });

  describe("under a copy-in kit", () => {
    it("imports each component from the app's own copy of it", () => {
      const { content } = written([field("reason", text)], {
        ...shadcn,
        componentsAlias: "~/ui",
      });

      expect(content).toContain('from "~/ui/table";');
      expect(content).toContain('from "~/ui/button";');
    });

    it("says which components the app still has to add, and names none for an installed kit", () => {
      expect(written([field("reason", text)], shadcn).table.copyIn).toEqual({
        components: ["button", "table"],
      });
      expect(written([field("reason", text)], mui).table.copyIn).toBeUndefined();
    });
  });
});

describe("a table of records that point at others", () => {
  const pointing = [
    field("title", text),
    field("boardId", { kind: "string", format: "uuid" }, { references: { resource: "Board" } }),
    field(
      "blockedBy",
      { kind: "string", format: "uuid" },
      { nullable: true, references: { resource: "Card" } },
    ),
  ];
  const drawn = (target: ViewTarget = mui): string => {
    const outcome = listTableFrom(
      { ...input(pointing), related: ["boardId", "blockedBy"] },
      target,
    );

    return outcome.kind === "failed" ? "" : outcome.value.file.content;
  };

  it("shows each by what the page says it is called, and the key where it says nothing", () => {
    expect(drawn()).toContain(
      "<TableCell>{related.boardId !== undefined ? (<VisitListTableRelated shown={related.boardId(row.boardId)} />) : (<>{row.boardId}</>)}</TableCell>",
    );
    expect(drawn()).toContain("related = {}, onView, onEdit, onRemove }: VisitListTableProps)");
  });

  it("asks nothing for a record that points at none", () => {
    expect(drawn()).toContain(
      '{row.blockedBy === null ? (<>{row.blockedBy ?? ""}</>) : related.blockedBy !== undefined ?',
    );
  });

  it("is drawn by shadcn as a plain link", () => {
    expect(drawn(shadcn)).toContain(
      'className="underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-current"',
    );
    expect(drawn(shadcn)).not.toContain("@mui/material");
  });

  it("is the table as it was where no field is named", () => {
    expect(written(pointing).content).not.toContain("related");
  });
});
