import type { ByRecord, TableColumn, TableColumnSort, UiAdapter } from "./adapters.js";
import { isProse } from "./bindings.js";
import type { Cell } from "./cell.js";
import { cellOf, dateFormatSetup, lastSegment, reasonFor } from "./cell.js";
import type {
  ComponentIR,
  ComponentModule,
  ElementNode,
  Expr,
  ImportMap,
  PropDecl,
  SetupBinding,
} from "./component-ir.js";
import {
  arrow,
  binary,
  call,
  cond,
  isDefined,
  lit,
  member,
  ref,
  undefinedExpr,
} from "./component-ir.js";
import type { FieldNode } from "./form-ir.js";
import { pointedComponent, relatedContent, relatedFields, relatedProp } from "./related.js";

/**
 * A table of records, assembled the way `assembleForm` assembles a form: this
 * module decides *what* is shown (which fields get a column, and how a value
 * becomes a line of text), and asks the UI adapter only what a table looks
 * like in its kit.
 *
 * It is the second kind of component built on ComponentIR, and the answer to
 * whether that model was general or only form-shaped: a table needed nothing
 * added to it. What it needed was one more thing asked of a UI adapter.
 *
 * The component draws and nothing else. It is handed its rows and it calls
 * back when a button is pressed; fetching, paging and deciding who may edit
 * are the page's, which is what lets one table serve a page that loads its
 * rows from the generated client and a test that hands it three.
 */

export type ListTableInput = Readonly<{
  /** The entity's name, which the component's is built on: `Order`. */
  name: string;
  /** What the table is a table of, as a person reads it: `Orders`. */
  label: string;
  /**
   * The record's fields, the server's own among them. A form leaves out what
   * the server owns; a list is of what is stored, so it shows those too.
   */
  fields: readonly FieldNode[];
  /** Name of the field that identifies a record, for each row's key. */
  key: string;
  /**
   * The type of one row and the module it is imported from. `wire` says the
   * rows have been through JSON on their way, so every date is ISO text
   * whatever the schema's own type for it.
   */
  record: Readonly<{ type: string; from: string; wire: boolean }>;
  /**
   * What whoever fetches the rows can ask for them in order of: the exported
   * type of what says so (`{ by, descending? }`, as the client's `list` takes
   * it), the module it is imported from, and the fields `by` can name.
   *
   * A column of one of those fields gets a heading that sorts, and the table
   * two props to go with them. A column reached into a group gets none even
   * where its last name is one of these: a list is put in order of a
   * top-level field, and `customer.name` is not the field `name`.
   *
   * Absent, or with none of its fields a column, the table is the one it is
   * without: no prop for an order nothing here could ask for.
   */
  sort?: Readonly<{ type: string; from: string; fields: readonly string[] }>;
  /**
   * The top-level fields that point at another resource's record and are
   * shown as that record where the table is told what it is (`related`, a
   * prop the table then takes). Absent or empty, the table takes no such
   * prop, and is the file it is without.
   */
  related?: readonly string[];
  /**
   * The top-level fields that are the table's columns, by name, in the order
   * of the columns: a layout's choice. A field not named has no column, and
   * is not said to have been left out, since leaving it out is what naming
   * the columns means. Each named has to be one `columnFields` lists.
   * Absent, every field that has a line of text has a column, in the
   * schema's order.
   */
  columns?: readonly string[];
  /**
   * Set where who may edit or remove a record is said by the record: the
   * table then takes `mayEdit`, `mayRemove` or both, and asks it of each row
   * before it draws the button. Absent, it takes neither.
   */
  byRecord?: ByRecord;
  /**
   * Set where whatever draws the table may hand it rows the routes have not
   * answered it with yet: a page of a project that keeps answers in a cache
   * draws what the cache held while the routes are asked. The table then
   * takes `held`, and while it holds every row's button is disabled, so
   * that nothing is opened on a record the routes may be about to refuse.
   * Absent, it takes no such prop, and is the file it is without.
   */
  held?: true;
  /**
   * The top-level fields whose column whatever draws the table may ask to have left
   * out: those a page may be held by, under the record they point at, where every row
   * would show the same one. The table then takes `without`, the name of the one to
   * leave out. Absent, or with none of them a column, it takes no such prop, and is
   * the file it is without.
   */
  without?: readonly string[];
}>;

export type AssembledListTable = Readonly<{
  /** Name of the component, and of the file that holds it. */
  componentName: string;
  module: ComponentModule;
  /** Every identifier the module may reference, and where it comes from. */
  imports: ImportMap;
  /**
   * The fields a column's heading puts the list in order of, in the order of
   * their columns. Empty where no heading sorts, and the component then takes
   * neither `sort` nor `onSort`: whatever draws it must hand it neither.
   */
  sorts: readonly string[];
  /**
   * The fields with no column, and why. Reported, and written into the
   * component's own comment, because a table that quietly lacked a field would
   * read as a record that lacked it.
   */
  omitted: readonly Readonly<{ field: FieldNode; reason: string }>[];
  /**
   * Whether the component takes `related`: only where a column draws a
   * record another points at. Whatever draws the table hands it `related`
   * where this holds and not otherwise, since a prop it does not declare is
   * a file that does not compile.
   */
  related: boolean;
  /**
   * Whether the component takes `without`: only where a column is of a field it may
   * be asked to leave out. Handed on as `related` is, and for its reason.
   */
  without: boolean;
}>;

const ROW = "row";

/** "Full name" under "Customer" reads "Customer full name"; "SKU" is left as it is. */
const within = (parent: string, child: string): string =>
  `${parent} ${/^[A-Z][a-z]/.test(child) ? `${child.charAt(0).toLowerCase()}${child.slice(1)}` : child}`;

type Placed =
  | Readonly<{
      kind: "column";
      header: string;
      cell: Cell;
      /**
       * The top-level field the column is the whole of. Absent for a column
       * reached into a group, which is a part of a field and not one.
       */
      of?: string;
      /** There where the field holds a paragraph and not a value. */
      prose?: true;
      /** What the cell draws in place of its text: the record a field points at. */
      content?: ElementNode;
    }>
  | Readonly<{ kind: "omitted"; field: FieldNode; reason: string }>;

const placeIn = (
  field: FieldNode,
  access: Expr,
  header: string,
  wire: boolean,
  of?: string,
  pointed?: string,
): Placed | undefined => {
  const cell = cellOf(field, access, wire);

  return cell === undefined
    ? undefined
    : {
        kind: "column",
        header,
        cell,
        ...(of === undefined ? {} : { of }),
        ...(field.shape.kind === "string" && isProse(field.shape) ? { prose: true } : {}),
        ...(pointed === undefined
          ? {}
          : { content: relatedContent(field, access, cell.cell, pointed) }),
      };
};

/**
 * Every field as a column, or as an omission with its reason.
 *
 * A group that is always there is flattened one level, so an order's customer
 * shows as "Customer full name" and "Customer email" and not as nothing. One
 * that may be absent is not: reaching into it needs a check per cell that a
 * reader of the generated table would have to see through.
 */
const place = (
  fields: readonly FieldNode[],
  wire: boolean,
  pointing: readonly FieldNode[],
  pointed: string,
): readonly Placed[] =>
  fields.flatMap((field): readonly Placed[] => {
    const access = member(ref(ROW), lastSegment(field));
    const own = placeIn(
      field,
      access,
      field.label,
      wire,
      lastSegment(field),
      pointing.includes(field) ? pointed : undefined,
    );

    if (own !== undefined) return [own];

    return field.shape.kind === "object" && !field.optional && !field.nullable
      ? field.shape.fields.map(
          (child): Placed =>
            placeIn(
              child,
              member(access, lastSegment(child)),
              within(field.label, child.label),
              wire,
            ) ?? { kind: "omitted", field: child, reason: reasonFor(child) },
        )
      : [{ kind: "omitted", field, reason: reasonFor(field) }];
  });

/**
 * The top-level fields a table can have a column for, by name, in the
 * schema's order: one with a line of text of its own, or a group that is
 * always there and has a field that does. For whoever reads a choice of
 * columns from a file, to refuse a name that is none of these and say which
 * there are.
 */
export const columnFields = (fields: readonly FieldNode[], wire: boolean): readonly string[] =>
  fields
    .filter((field) => place([field], wire, [], "").some((entry) => entry.kind === "column"))
    .map(lastSegment);

/**
 * Whether a field is a key nobody reads: a UUID no client sends, which is one
 * the service makes. A number is read ("order 42"), and so is a key somebody
 * wrote.
 */
const madeKey = (field: FieldNode, key: string): boolean =>
  lastSegment(field) === key &&
  field.readOnly === true &&
  field.shape.kind === "string" &&
  field.shape.format === "uuid";

/**
 * The key a table of these fields leaves out where nobody chose its columns:
 * one the service makes, in a record that has something else to show.
 *
 * It was the first column of every list and the widest, 36 characters that
 * squeezed what the record says into what was left, and on a phone it was the
 * whole screen. A row is still keyed by it and its buttons are still named by
 * it, so nothing that finds a row by its key has lost it. A layout that names
 * it has its column.
 */
const keptBack = (
  fields: readonly FieldNode[],
  columns: readonly string[] | undefined,
  key: string,
  wire: boolean,
): FieldNode | undefined => {
  if (columns !== undefined) return undefined;

  const made = fields.find((field) => madeKey(field, key));
  const others = fields.filter((field) => field !== made);

  return made !== undefined && columnFields(others, wire).length > 0 ? made : undefined;
};

/**
 * `fields` as a choice of columns has them: those named, in the order named.
 * Where none is named, all of them but the one kept back.
 */
const chosen = (
  fields: readonly FieldNode[],
  columns: readonly string[] | undefined,
  back: FieldNode | undefined,
): readonly FieldNode[] =>
  columns === undefined
    ? fields.filter((field) => field !== back)
    : columns.flatMap((name) => fields.filter((field) => lastSegment(field) === name));

/** The two props a table with a heading that sorts is handed, and the `const`s read out of them. */
const SORT = "sort";
const ON_SORT = "onSort";
const SORTED_BY = "sortedBy";
const SORTED_DESCENDING = "sortedDescending";
const SORTED_DIRECTION = "sortedDirection";

/**
 * What the rows are in order of, read out of `sort` once and before the
 * markup. Each heading then compares one name with its own, and none of them
 * has to ask first whether there is a `sort` at all: a table of eight columns
 * would ask eight times.
 *
 * The direction is put into the words `aria-sort` takes here as well, once,
 * so that a heading's cell says its own in one short line: which of three
 * things it says would otherwise be two questions, one inside the other, in
 * every heading.
 */
const sortSetup: readonly SetupBinding[] = [
  { name: SORTED_BY, init: cond(isDefined(ref(SORT)), member(ref(SORT), "by"), undefinedExpr) },
  {
    name: SORTED_DESCENDING,
    init: binary(
      "&&",
      isDefined(ref(SORT)),
      // `=== true`: left out, it is from the smallest, as the routes read it.
      binary("===", member(ref(SORT), "descending"), lit(true)),
    ),
  },
  {
    name: SORTED_DIRECTION,
    init: cond(ref(SORTED_DESCENDING), lit("descending"), lit("ascending")),
  },
];

/**
 * What the heading of the column of one field says and does about the order.
 *
 * The field's name goes in as a string literal and nowhere as a property: a
 * name is whatever the schema called it, and `"unit-price"` is as good a
 * thing to sort by as `total`. It is also what holds the heading to the
 * routes. `onSort` takes the client's own `by`, so a heading for a field the
 * routes stop sorting by is a file that stops compiling.
 */
const sortOf = (by: string): TableColumnSort => {
  const active = binary("===", ref(SORTED_BY), lit(by));
  const descending = ref(SORTED_DESCENDING);

  return {
    offered: isDefined(ref(ON_SORT)),
    active,
    descending,
    direction: cond(active, ref(SORTED_DIRECTION), lit("none")),
    press: arrow([], call(ref(ON_SORT), [lit(by)])),
  };
};

const sortProps = (type: string): readonly PropDecl[] => [
  {
    name: SORT,
    // `| undefined` spelled out, for the reason the callbacks below spell it:
    // a page hands on what its state holds, and that is nothing while the
    // list is in its own order.
    type: `${type} | undefined`,
    uses: [type],
    optional: true,
    doc: "What the rows are in order of, as whoever fetched them asked for them: the heading of that column then says so, where `onSort` is handed too (without it the headings are text, and say nothing of an order). Leave it out, or hand `undefined`, for rows in the list's own order.",
  },
  {
    name: ON_SORT,
    type: `((by: ${type}["by"]) => void) | undefined`,
    uses: [type],
    optional: true,
    doc: "Given, the heading of each column the list can be put in order of is a button that calls this with its field's name. The table puts nothing in order itself: what a press comes to is its caller's, which asks for the rows again and hands back `sort`. Leave it out and those headings are plain.",
  },
];

const docOf = (
  label: string,
  omitted: readonly Readonly<{ field: FieldNode; reason: string }>[],
  sorts: boolean,
  back: FieldNode | undefined,
): string =>
  [
    `${label}, one to a row. It draws what it is handed and calls back when a button is pressed: loading the rows, paging them${sorts ? ", putting them in order" : ""} and deciding who may edit are the page's.`,
    ...(omitted.length === 0
      ? []
      : [
          `Not shown, having no single line of text to show: ${omitted
            .map((entry) => `${entry.field.path.join(".")} (${entry.reason})`)
            .join(", ")}.`,
        ]),
    // For whoever reads the file and wonders where the key went.
    ...(back === undefined
      ? []
      : [
          `Not shown: ${back.path.join(".")}, the key the service makes. Name it in the resource's "layout" (under "list") to have a column for it.`,
        ]),
  ].join(" ");

/** The prop that says whether one row has a button, where rows differ in it. */
const mayProp = (name: string, button: string, record: string): PropDecl => ({
  name,
  type: `((record: ${record}) => boolean) | undefined`,
  uses: [record],
  optional: true,
  doc: `Asked of each row's record where given: a row it answers false for has no ${button} button. Left out, every row has one.`,
});

/**
 * The prop a table takes where the rows it is handed may be ones the routes
 * have not answered with yet. `false` where it is left out: a table drawn
 * by a screen that knows nothing of this is the table it always was.
 */
const HELD_PROP = {
  name: "held",
  type: "boolean",
  optional: true,
  defaultValue: lit(false),
  doc: "Set while the rows are what a cache held and not yet what the routes answered with: every row's button is then disabled, so that nothing is opened on a record the routes may be about to refuse. Left out, none is.",
} as const;

const WITHOUT = "without";

/** The prop that says which column is left out, of those that may be. */
const withoutProp = (fields: readonly string[]): PropDecl => ({
  name: WITHOUT,
  type: `${fields.map((field) => JSON.stringify(field)).join(" | ")} | undefined`,
  optional: true,
  doc: "The field whose column is left out: for rows drawn under the one record it points at, which are all of that record. Left out, every column is drawn.",
});

/** Nobody asked, or the record is one it answers yes for. */
const offeredBy = (name: string, row: Expr): Expr =>
  binary("||", binary("===", ref(name), undefinedExpr), call(ref(name), [row]));

export const assembleListTable = (input: ListTableInput, ui: UiAdapter): AssembledListTable => {
  const componentName = `${input.name}ListTable`;
  // The one component beside the table, for a cell that shows a record
  // another points at. Named after the table, as a form's lists are after it.
  const pointed = `${componentName}Related`;
  // Only the fields that are columns: a field a layout left out is not
  // drawn, so it is not asked about either.
  const back = keptBack(input.fields, input.columns, input.key, input.record.wire);
  const fields = chosen(input.fields, input.columns, back);
  const pointing = relatedFields(fields, input.related);
  const placed = place(fields, input.record.wire, pointing, pointed);
  const columns = placed.flatMap((entry) => (entry.kind === "column" ? [entry] : []));
  const omitted = placed.flatMap((entry) =>
    entry.kind === "omitted" ? [{ field: entry.field, reason: entry.reason }] : [],
  );
  const record = input.record.type;
  const row = ref(ROW);
  const sortable = input.sort?.fields ?? [];
  // In the order of the columns, which is the order a person meets them in.
  const sorts = columns.flatMap((column) =>
    column.of !== undefined && sortable.includes(column.of) ? [column.of] : [],
  );
  // Only where a heading sorts: a table with no such heading takes no prop
  // for an order and imports no type for one, and is the file it always was.
  const sort = sorts.length === 0 ? undefined : input.sort;
  // The columns that may be left out: those of a field the page may be held by.
  const leaving = columns.flatMap(({ of }) =>
    of !== undefined && input.without?.includes(of) === true ? [of] : [],
  );
  const drawn = (field: string): Expr => binary("!==", ref(WITHOUT), lit(field));
  const shown: readonly TableColumn[] = columns.map((column) => ({
    header: column.header,
    cell: column.cell.cell,
    numeric: column.cell.numeric,
    ...(column.prose === undefined ? {} : { prose: column.prose }),
    ...(column.of !== undefined && sorts.includes(column.of) ? { sort: sortOf(column.of) } : {}),
    ...(column.content === undefined ? {} : { content: column.content }),
    ...(column.of !== undefined && leaving.includes(column.of) ? { shown: drawn(column.of) } : {}),
  }));
  // Only where a column draws one: a table with none takes no prop for it.
  const related = columns.some((column) => column.content !== undefined);

  const root: ComponentIR = {
    name: componentName,
    doc: docOf(input.label, omitted, sort !== undefined, back),
    props: [
      {
        name: "rows",
        type: `readonly ${record}[]`,
        uses: [record],
        optional: false,
        doc: "The records to show, in the order to show them.",
      },
      {
        name: "emptyLabel",
        type: "string",
        optional: true,
        defaultValue: lit(`No ${input.label.toLowerCase()} to show.`),
        doc: "What stands in place of the rows when there are none.",
      },
      ...(sort === undefined ? [] : sortProps(sort.type)),
      ...(related ? [relatedProp(pointing, "row")] : []),
      {
        name: "onView",
        type: `((record: ${record}) => void) | undefined`,
        uses: [record],
        optional: true,
        doc: "Given, each row has a View button that calls this with the row's record, for whatever shows one record on its own.",
      },
      {
        name: "onEdit",
        // `| undefined` spelled out: a page decides by role (`may ? open :
        // undefined`), and under `exactOptionalPropertyTypes` an optional prop
        // alone would refuse that.
        type: `((record: ${record}) => void) | undefined`,
        uses: [record],
        optional: true,
        doc: "Given, each row has an Edit button that calls this with the row's record. Leave it out for someone who may not edit: the button is then not drawn at all.",
      },
      ...(input.byRecord?.edit === true ? [mayProp("mayEdit", "Edit", record)] : []),
      {
        name: "onRemove",
        type: `((record: ${record}) => void) | undefined`,
        uses: [record],
        optional: true,
        doc: "Given, each row has a Remove button that calls this with the row's record. Leave it out for someone who may not remove.",
      },
      ...(input.byRecord?.remove === true ? [mayProp("mayRemove", "Remove", record)] : []),
      ...(input.held === true ? [HELD_PROP] : []),
      ...(leaving.length === 0 ? [] : [withoutProp(input.without ?? [])]),
    ],
    setup: [
      ...dateFormatSetup(columns.map((column) => column.cell.format)),
      ...(sort === undefined ? [] : sortSetup),
    ],
    root: ui.table({
      label: input.label,
      columns: shown,
      rows: ref("rows"),
      row: ROW,
      key: member(row, input.key),
      actions: [
        // First: looking is what most rows are opened for, and it changes nothing.
        { label: "View", handler: ref("onView") },
        {
          label: "Edit",
          handler: ref("onEdit"),
          ...(input.byRecord?.edit === true ? { offered: offeredBy("mayEdit", row) } : {}),
        },
        {
          label: "Remove",
          handler: ref("onRemove"),
          ...(input.byRecord?.remove === true ? { offered: offeredBy("mayRemove", row) } : {}),
        },
      ],
      ...(input.held === true ? { withheld: ref(HELD_PROP.name) } : {}),
      empty: ref("emptyLabel"),
      // One fewer while one of them is left out, and the column of buttons counted.
      // Only one ever is: a page is under one record.
      ...(leaving.length === 0
        ? {}
        : {
            span: cond(
              leaving.map(drawn).reduce((all, one) => binary("&&", all, one)),
              lit(columns.length + 1),
              lit(columns.length),
            ),
          }),
    }),
  };

  return {
    componentName,
    module: {
      name: componentName,
      // Above the table, which draws it.
      components: related ? [pointedComponent(pointed, ui), root] : [root],
    },
    imports: {
      ...ui.imports,
      [record]: { from: input.record.from, typeOnly: true },
      ...(sort === undefined ? {} : { [sort.type]: { from: sort.from, typeOnly: true } }),
      ...(related ? { MouseEvent: { from: "react", typeOnly: true } } : {}),
    },
    sorts,
    omitted,
    related,
    without: leaving.length > 0,
  };
};
