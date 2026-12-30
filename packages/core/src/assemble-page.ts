import type {
  ListFilterControl,
  ListFilterSite,
  ListPageBinding,
  ListPageRangeBinding,
  ListRangeControl,
  ListRangeEndSite,
  ListRangeKind,
  ListRangeSite,
  UiAdapter,
} from "./adapters.js";
import type {
  ComponentIR,
  ComponentModule,
  ElementNode,
  Expr,
  ImportMap,
  PropBinding,
} from "./component-ir.js";
import {
  binary,
  call,
  cond,
  element,
  exprProp,
  isDefined,
  lit,
  member,
  object,
  ref,
  staticProp,
  when,
} from "./component-ir.js";
import { isProse } from "./bindings.js";
import type { FieldNode } from "./form-ir.js";

/**
 * A page of one resource's records, assembled the way a form and a table are:
 * this module decides what the page is made of and what each part is wired
 * to, and asks the UI adapter only what a page looks like in its kit.
 *
 * It is the first component here that is made of other generated components.
 * It draws the resource's table and, in a dialog, the resource's form, and
 * writes neither: it is handed their names and where they are, and uses them
 * as any page written by hand would.
 *
 * Nothing the page *does* is in this file or in the component it describes.
 * Loading, paging, opening the form on a record, saving and removing are the
 * state module's (a hook, so the framework's to write), and the component is
 * one call to it followed by markup. That split is the one a form already
 * has, and for the same reason: swapping the UI kit must not touch what the
 * page does, and reading what it does must not mean reading markup.
 */

/** One field the list can be narrowed by: its name, what a person calls it, and how it is asked for. */
export type ListPageFilter = Readonly<{
  name: string;
  label: string;
  control: ListFilterControl;
  /**
   * Given for a field whose value is another record's key: what one of those records
   * is called mid-sentence, and whether `control` is drawn where there is nothing to
   * pick from. See `ListPageSite.filters`.
   */
  pick?: Readonly<{ noun: string; typed: boolean }>;
}>;

/**
 * How a field a list can be narrowed by is asked for, or `undefined` for one
 * with no control. Asked only of a field the routes can narrow by, so this
 * does not decide that. What it decides is whether "exactly this" is something
 * a person would type or pick.
 *
 * Two kinds of text are not. Nobody types a paragraph and expects it to be a
 * stored value to the letter (`isProse`, which is also what gives a form's
 * field several lines), and a secret is not something to look a record up by.
 *
 * A paragraph has a box all the same where `contains` says its routes can be
 * asked for the records whose text contains what was typed: a word of a
 * message is what somebody remembers of it, and without the box a list of
 * messages could not be searched by the one thing they are.
 *
 * The `default` arm is the shapes no route narrows by (a date, a list, a
 * group and the rest): nothing here gives one a control it could not use.
 */
export const listFilterControl = (
  field: FieldNode,
  contains = false,
): ListFilterControl | undefined => {
  const { shape } = field;

  switch (shape.kind) {
    case "string":
      return shape.format === "password" || (isProse(shape) && !contains)
        ? undefined
        : { kind: "text" };
    case "number":
      return { kind: "number" };
    case "boolean":
      return {
        kind: "choice",
        // The words a table shows for the same two values.
        options: [
          { value: "true", label: "Yes" },
          { value: "false", label: "No" },
        ],
      };
    case "enum":
      return {
        kind: "choice",
        options: shape.options.map((option) => ({
          value: String(option.value),
          label: option.label,
        })),
      };
    default:
      return undefined;
  }
};

/**
 * How much of the controls over a list stays on their row, counted in boxes:
 * a field is one and a range is its two ends. Four of them, with the buttons
 * beside, are about as wide as a page is on a desk. More than that wrapped
 * onto a second and third row, and the list a person came for began halfway
 * down the window, under ranges of the two stamps every record has.
 */
export const LIST_FILTERS_ROW = 4;

/**
 * Which of a list's controls are folded away behind a button, by the names
 * the state keeps them under: a field's own, and both ends of a range. In the
 * order they are drawn, fields and then ranges, the first that would take the
 * row past `LIST_FILTERS_ROW` is folded and so is every one after it: a later
 * one that happened to fit would be drawn out of its order.
 *
 * Asked once, by whatever writes the page's state, which then says what it
 * folded (`ListPageBinding.folded`) to whoever draws the page. Empty where
 * everything fits, which is most lists.
 */
export const foldedListFilters = (
  fields: readonly string[],
  ranges: readonly Readonly<{ from: string; to: string }>[],
): readonly string[] => {
  const controls = [
    ...fields.map((name) => ({ names: [name], takes: 1 })),
    ...ranges.map(({ from, to }) => ({ names: [from, to], takes: 2 })),
  ];

  return controls.flatMap(({ names }, at) =>
    controls.slice(0, at + 1).reduce((taken, control) => taken + control.takes, 0) >
    LIST_FILTERS_ROW
      ? names
      : [],
  );
};

/** One field the list can be narrowed to a range of: its name, and what a person calls it. */
export type ListPageRange = Readonly<{ name: string; label: string }>;

/**
 * The first day a list can be asked about and the last, as a date control
 * holds a day: the years the routes read, which are those ISO text spells in
 * four digits, but for the year 0000, which it can spell and no calendar a
 * database keeps has.
 *
 * Said once, here, for the two that need it: the markup, which tells a date
 * control not to offer a day outside them, and the state, which refuses one
 * that arrives anyway and keeps the points in time it asks for inside them.
 */
export const LIST_RANGE_DAYS = { first: "0001-01-01", last: "9999-12-31" } as const;

/**
 * How an end of each kind of range is asked for. A whole number and one with
 * a fraction are both typed, and told apart because a touch device brings up
 * a different keypad for each. A day and a point in time are both picked as a
 * day: nobody narrows a list to what was made since nine seconds past ten,
 * and the state reads a day as where that day starts or ends for whoever
 * picked it.
 *
 * A record with an entry for each kind, so that a fifth kind of range has to
 * say here what its control is.
 */
const RANGE_CONTROLS: Readonly<Record<ListRangeKind, ListRangeControl>> = {
  integer: { kind: "whole" },
  number: { kind: "decimal" },
  date: { kind: "day", ...LIST_RANGE_DAYS },
  instant: { kind: "day", ...LIST_RANGE_DAYS },
};

export const listRangeControl = (kind: ListRangeKind): ListRangeControl => RANGE_CONTROLS[kind];

/**
 * What an end's control is called after its field: "Total from", "Total to".
 * The routes' own two words for the ends, which is what whoever reads the
 * address the page asks at will see there as well.
 */
const END_LABELS: Readonly<Record<"from" | "to", string>> = { from: "from", to: "to" };

export type ListPageInput = Readonly<{
  /** The entity's name, which the component's is built on: `Order`. */
  name: string;
  /** What the page is a page of, as a person reads it: `Orders`. */
  title: string;
  /** One of them, as it is said mid-sentence: `order`, `purchase order`. */
  noun: string;
  /** The generated client: the exported type of one, and its module. */
  client: Readonly<{ type: string; from: string }>;
  /**
   * The table of the same records: its component, and its module. Where
   * `state.sorts` holds it is handed `sort` and `onSort`, so that has to be a
   * table with a heading that sorts: whoever makes the two makes the state
   * hold an order only for such a table.
   *
   * `related` is `false` for a table that takes no `related`, which one
   * whose columns were chosen may be: none of them need be a field that
   * points at another record. It is then handed none, where the record in
   * view still is.
   *
   * `held` is `true` for a table that takes `held`, which is one written
   * for a project whose pages read through a cache. It is handed the page's
   * own where the state has one (`state.held`), and nothing otherwise.
   *
   * `without` is `true` for a table that takes `without`: one with a column for
   * a field the page may be held by (`state.under`), which is then the field the page
   * is held by.
   */
  table: Readonly<{
    component: string;
    from: string;
    related?: false;
    held?: true;
    without?: true;
  }>;
  /**
   * The resource's form: its component and its folder. Absent where nothing
   * on the page opens one, which `state.can` already says. `columns` is the
   * most columns its layout has, where that is more than one, for the dialog
   * it is opened in to be wide enough for. `given` is `true` for a form
   * that takes the values of fields it has no control for: the state holds
   * them beside the record the form is open on, and the form is handed them.
   */
  form?: Readonly<{ component: string; from: string; columns?: 2 | 3; given?: true }>;
  /**
   * The fields the list is narrowed by, in the order their controls are drawn.
   * The same fields the state was given, which `state.filters` names: one
   * with no handle there is not drawn. Absent or empty, the page has no controls.
   */
  filters?: readonly ListPageFilter[];
  /**
   * The fields the list is narrowed to a range of, in the order their pairs
   * of controls are drawn, after the controls of `filters`. The same fields
   * the state was given, which `state.ranges` names: what the ends of each are
   * and where the page's handle keeps them is read from there, and one the
   * state does not hold is not drawn. Absent or empty, the page has no such
   * controls.
   */
  ranges?: readonly ListPageRange[];
  /**
   * The component that draws one record: its name, its module, and the
   * exported type of the record it is handed (the client's, which this page
   * already imports the client from). Absent where none was written, which
   * `state.details` already says. `related` is `false` for one that takes
   * no `related`, as it is for `table` and for the same reason: which fields
   * it shows may have been chosen.
   */
  details?: Readonly<{ component: string; from: string; record: string; related?: false }>;
  state: ListPageBinding;
}>;

export type AssembledListPage = Readonly<{
  componentName: string;
  module: ComponentModule;
  imports: ImportMap;
  /** The pick the list is narrowed with, in a module of its own, where a field has one. */
  pick?: Readonly<{ componentName: string; module: ComponentModule; imports: ImportMap }>;
}>;

/** Name the page's handle is bound to in the component. */
const PAGE = "page";

/**
 * How many records a page asks for when it is not told. Small enough to read
 * without scrolling far, and well inside what generated routes will answer
 * with in one reply.
 */
const DEFAULT_PAGE_SIZE = 25;

const handle = (name: string): Expr => member(ref(PAGE), name);

/**
 * The fields a control is drawn for: those the state holds a handle for. The
 * two were told the same list, and this is what holds them to it.
 */
const filtersOf = (input: ListPageInput): readonly ListPageFilter[] =>
  (input.filters ?? []).filter((filter) => input.state.filters.includes(filter.name));

/**
 * The ranges a pair of controls is drawn for, each with what the state says
 * of it: held to the state's list as the fields are, and for the same reason.
 */
const rangesOf = (input: ListPageInput): readonly (ListPageRange & ListPageRangeBinding)[] =>
  (input.ranges ?? []).flatMap((range) => {
    const held = input.state.ranges.find((candidate) => candidate.name === range.name);

    return held === undefined ? [] : [{ ...range, ...held }];
  });

const docOf = (input: ListPageInput): string => {
  const { can } = input.state;
  const writes = [...(can.create ? ["add one"] : []), ...(can.edit ? ["change one"] : [])].join(
    " and to ",
  );

  return [
    `${input.title}, as a page: the list, a page of it at a time`,
    ...(filtersOf(input).length > 0 || rangesOf(input).length > 0
      ? [", narrowed by the controls over it"]
      : []),
    ...(input.state.sorts ? [", put in order by a press of a column's heading"] : []),
    ...(input.state.details && input.details !== undefined
      ? [", one record opened to be read on its own"]
      : []),
    ...(writes === "" ? [] : [`, the form in a dialog to ${writes}`]),
    ...(can.remove ? [", and a question before one is removed"] : []),
    ...(input.state.news === true
      ? [". A line over it says how many are new since the list was last asked for"]
      : []),
    `. Everything it does is in \`${input.state.hook}\`; this is what it looks like.`,
    ...(input.state.mayType === undefined
      ? []
      : [
          " `may` decides which buttons are drawn and is not what keeps anyone out: the routes' own rules do that, and someone they refuse is told so here.",
        ]),
  ].join("");
};

export const assembleListPage = (input: ListPageInput, ui: UiAdapter): AssembledListPage => {
  const componentName = `${input.name}ListPage`;
  const { can, mayType } = input.state;
  const editor = input.form !== undefined && (can.create || can.edit) ? input.form : undefined;
  const record = member(handle("editing"), "record");
  const viewer = input.state.details ? input.details : undefined;
  const viewed = member(handle("viewing"), "record");
  const filters = filtersOf(input);
  const ranges = rangesOf(input);
  const narrows = filters.length > 0 || ranges.length > 0;
  // One end of a range: kept by the page's handle under the name the routes
  // take it by, which is the state's to say and is not put together here.
  const end = (parameter: string, label: string): ListRangeEndSite => {
    const held = member(handle("narrowing"), parameter);

    return {
      label,
      value: member(held, "value"),
      change: member(held, "setValue"),
      error: member(held, "error"),
    };
  };
  const plural = input.title.toLowerCase();
  // One component for however many fields are picked: what differs is handed to it.
  const pickName = `${input.name}ListPick`;
  const picked = filters.some((filter) => filter.pick !== undefined);

  const under = input.state.under;
  // Whether the page is held by one field: what it leaves out then is that field's.
  const notHeldBy = (field: string): Expr => binary("!==", handle("heldBy"), lit(field));
  const holds = (name: string): boolean => under?.fields.includes(name) === true;
  const [first] = filters;
  // One control and no other: with it goes the group it is in, which would be two
  // buttons over a list and nothing to press them about.
  const only =
    filters.length === 1 && ranges.length === 0 && first !== undefined && holds(first.name)
      ? first.name
      : undefined;

  // What the state folded away, which is what it keeps `more` for: a field by
  // its own name, and a range by its first end's (both ends are folded, or
  // neither).
  const isFolded = (name: string): boolean => input.state.folded?.includes(name) === true;
  const folds =
    filters.some(({ name }) => isFolded(name)) || ranges.some(({ from }) => isFolded(from));
  const fieldSite = (filter: ListPageFilter): ListFilterSite => {
    const held = member(handle("narrowing"), filter.name);

    return {
      name: filter.name,
      label: filter.label,
      control: filter.control,
      value: member(held, "value"),
      change: member(held, "setValue"),
      // Only a number can be held wrongly, and only its handle has anything
      // to say about it.
      ...(filter.control.kind === "number" ? { error: member(held, "error") } : {}),
      ...(filter.pick === undefined
        ? {}
        : {
            pick: {
              drawn: element(pickName, [
                staticProp("label", filter.label),
                exprProp("held", held),
                exprProp("from", member(held, "from")),
                staticProp("noun", filter.pick.noun),
              ]),
              from: member(held, "from"),
              typed: filter.pick.typed,
            },
          }),
      ...(holds(filter.name) && only === undefined ? { shown: notHeldBy(filter.name) } : {}),
    };
  };
  const rangeSite = (range: (typeof ranges)[number]): ListRangeSite => ({
    label: range.label,
    control: listRangeControl(range.kind),
    from: end(range.from, `${range.label} ${END_LABELS.from}`),
    to: end(range.to, `${range.label} ${END_LABELS.to}`),
  });

  const related = input.state.related;
  // What the state says of the records the rows point at, handed on as it is.
  const relatedTo: readonly PropBinding[] =
    related === undefined ? [] : [exprProp("related", handle("related"))];

  const table: ElementNode = element(input.table.component, [
    exprProp("rows", handle("rows")),
    // Said in the table's own empty row, so that the headings are there from
    // the first paint and the page does not jump when the rows arrive.
    exprProp(
      "emptyLabel",
      cond(
        handle("loading"),
        lit(`Loading ${plural}...`),
        // An empty list and a list narrowed to nothing are not the same news:
        // the second is put right by the controls over it.
        narrows
          ? cond(handle("narrowed"), lit(`No ${plural} match.`), lit(`No ${plural} to show.`))
          : lit(`No ${plural} to show.`),
      ),
    ),
    // What the list was asked for in order of, for the heading of that column
    // to say, and what a heading calls when it is pressed. Both or neither:
    // the state holds an order only where the table has a heading that sorts,
    // and a table with none takes no such prop.
    ...(input.state.sorts
      ? [exprProp("sort", handle("sort")), exprProp("onSort", handle("sortBy"))]
      : []),
    // Somebody else's to answer where they asked to: an app with a page for
    // one record sends View there. Otherwise the record is opened over the list.
    ...(viewer === undefined
      ? []
      : [exprProp("onView", binary("??", ref("onView"), handle("view")))]),
    // Handed on as they are: each is `undefined` for someone who may not, and
    // a table draws no button for a callback it was not given.
    ...(can.edit ? [exprProp("onEdit", handle("edit"))] : []),
    ...(input.state.byRecord?.edit === true ? [exprProp("mayEdit", handle("mayEdit"))] : []),
    ...(can.remove ? [exprProp("onRemove", handle("remove"))] : []),
    ...(input.state.byRecord?.remove === true ? [exprProp("mayRemove", handle("mayRemove"))] : []),
    // Whether the rows are what a cache held, for the table to withhold what
    // acts on one until the routes have answered. Both or neither: a table
    // that takes no such prop is handed none.
    ...(input.state.held === true && input.table.held === true
      ? [exprProp("held", handle("held"))]
      : []),
    ...(under !== undefined && input.table.without === true
      ? [exprProp("without", handle("heldBy"))]
      : []),
    ...(input.table.related === false ? [] : relatedTo),
  ]);

  // Which of the two the dialog is open for is read off the record it was
  // opened on. A page that can only do one of them has nothing to read.
  const either = (onRecord: string, onNothing: string): Expr =>
    can.create && can.edit
      ? cond(isDefined(record), lit(onRecord), lit(onNothing))
      : lit(can.edit ? onRecord : onNothing);

  const root: ComponentIR = {
    name: componentName,
    doc: docOf(input),
    props: [
      {
        name: "client",
        type: input.client.type,
        uses: [input.client.type],
        optional: false,
        doc: "The routes, called. Make it once, outside the component or in a `useMemo`: a new client is a reason to load the list again, so one made on every render loads on every render.",
      },
      {
        name: "pageSize",
        type: "number",
        optional: true,
        defaultValue: lit(DEFAULT_PAGE_SIZE),
        doc: "How many records are asked for at a time.",
      },
      ...(viewer === undefined
        ? []
        : [
            {
              name: "onView",
              // `| undefined` spelled out: an app decides by whether it has
              // somewhere to send a record (`go ? open : undefined`), and under
              // `exactOptionalPropertyTypes` an optional prop alone would refuse that.
              type: `((record: ${input.details?.record ?? ""}) => void) | undefined`,
              uses: [input.details?.record ?? ""],
              optional: true,
              doc: "Given, a row's View calls this with the row's record in place of opening it over the list: for an app that has a page for one record, to go there. Left out, View opens the record in a dialog.",
            },
          ]),
      ...(related === undefined
        ? []
        : [
            {
              name: "related",
              type: related.type,
              uses: [related.type],
              optional: true,
              doc: `For each field whose value is another record's key, that resource's client (and, where there is one, how to link to one of its records): the table and the record in view then show each record by what it is called, and the form${picked ? " and the controls over the list offer" : " offers"} what there is to pick. Left out, every key is shown and typed as it is.`,
            },
          ]),
      ...(under === undefined
        ? []
        : [
            {
              name: "under",
              // `| undefined` spelled out, for the reason `onView` gives.
              type: `${under.type} | undefined`,
              uses: [under.type],
              optional: true,
              doc: `Given, the page is one of the ${plural} that point at this one record, for that record's own page to draw under it: the list is always asked for so, whatever its controls hold, and the field is given to a new ${input.noun}. The field has no control and no column then, the heading is a level further in, and a file of records is not taken in: its rows say for themselves what they point at. Give the page a \`key\` of the record's, so that another record's list starts anew. Left out, the page is of all of them.`,
            },
          ]),
      ...(mayType === undefined
        ? []
        : [
            {
              name: "may",
              type: mayType,
              uses: [mayType],
              optional: true,
              defaultValue: object({}),
              doc: "What whoever is looking may do. Each is allowed unless it says `false`, and a button for something not allowed is not drawn.",
            },
          ]),
    ],
    setup: [
      {
        name: PAGE,
        init: call(ref(input.state.hook), [
          object({
            client: ref("client"),
            pageSize: ref("pageSize"),
            ...(mayType === undefined ? {} : { may: ref("may") }),
            ...(related === undefined ? {} : { related: ref("related") }),
            ...(under === undefined ? {} : { under: ref("under") }),
          }),
        ]),
      },
    ],
    root: ui.listPage({
      title: input.title,
      ...(under === undefined ? {} : { held: isDefined(handle("heldBy")) }),
      id: componentName.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase(),
      problem: handle("problem"),
      reload: handle("reload"),
      ...(input.state.news === true
        ? {
            news: {
              said: member(handle("news"), "said"),
              again: member(handle("news"), "again"),
              // Not "Show": the list is asked for as it is in view, and what is
              // new may be on another page of it.
              label: "Refresh",
            },
          }
        : {}),
      ...(can.export ? { export: { label: "Export", handler: handle("exportList") } } : {}),
      // Where New is drawn, and withheld from whoever New is: a file of records
      // is records created.
      ...(can.import && can.create && editor !== undefined
        ? {
            import: {
              label: "Import",
              busyLabel: "Importing...",
              // A file is offered where either matches. The name is what is
              // sure: a machine with a spreadsheet program may type a CSV as
              // that program's (`application/vnd.ms-excel`), and not as CSV.
              accept: ".csv,text/csv",
              handler: handle("importFile"),
              picker: handle("picker"),
              picked: handle("picked"),
              sending: handle("importing"),
              outcome: handle("imported"),
              dismiss: handle("dismissImport"),
            },
          }
        : {}),
      ...(can.create && editor !== undefined
        ? { create: { label: `New ${input.noun}`, handler: handle("create") } }
        : {}),
      ...(!narrows
        ? {}
        : {
            filters: {
              fields: filters.filter(({ name }) => !isFolded(name)).map(fieldSite),
              ...(only === undefined ? {} : { shown: notHeldBy(only) }),
              ranges: ranges.filter(({ from }) => !isFolded(from)).map(rangeSite),
              apply: handle("narrow"),
              clear: handle("showAll"),
              ...(!folds
                ? {}
                : {
                    more: {
                      fields: filters.filter(({ name }) => isFolded(name)).map(fieldSite),
                      ranges: ranges.filter(({ from }) => isFolded(from)).map(rangeSite),
                      open: member(handle("more"), "open"),
                      toggle: member(handle("more"), "toggle"),
                      label: member(handle("more"), "label"),
                    },
                  }),
            },
          }),
      table,
      pager: { range: handle("range"), previous: handle("previous"), next: handle("next") },
      ...(viewer === undefined
        ? {}
        : {
            details: {
              open: member(handle("viewing"), "open"),
              title: `${input.noun.charAt(0).toUpperCase()}${input.noun.slice(1)}`,
              close: handle("closeDetails"),
              ...(can.edit ? { edit: handle("editViewed") } : {}),
              // Nothing until a record has been opened, and the same record
              // while the dialog is on its way shut.
              body: when(
                isDefined(viewed),
                element(viewer.component, [
                  exprProp("record", viewed),
                  ...(viewer.related === false ? [] : relatedTo),
                ]),
              ),
            },
          }),
      ...(editor === undefined
        ? {}
        : {
            editor: {
              open: member(handle("editing"), "open"),
              title: either(`Edit ${input.noun}`, `New ${input.noun}`),
              close: handle("close"),
              form: element(editor.component, [
                exprProp("onSubmit", handle("save")),
                ...(editor.given === true
                  ? [exprProp("given", member(handle("editing"), "given"))]
                  : []),
                exprProp("submitLabel", either("Save", "Create")),
                exprProp("onCancel", handle("close")),
                ...(related?.choices === true ? [exprProp("choices", handle("choices"))] : []),
              ]),
              ...(editor.columns === undefined ? {} : { columns: editor.columns }),
            },
          }),
      ...(can.remove
        ? {
            removal: {
              open: isDefined(handle("removing")),
              title: `Remove this ${input.noun}?`,
              warning: "It cannot be brought back afterwards.",
              cancel: handle("keep"),
              confirm: handle("confirmRemove"),
            },
          }
        : {}),
    }),
  };

  return {
    componentName,
    module: { name: componentName, components: [root] },
    ...(picked
      ? {
          pick: {
            componentName: pickName,
            module: {
              name: pickName,
              preamble: ui.pickShared,
              components: [ui.listPick(pickName)],
            },
            imports: ui.imports,
          },
        }
      : {}),
    imports: {
      ...ui.imports,
      ...(picked ? { [pickName]: { from: `./${pickName}`, typeOnly: false } } : {}),
      [input.client.type]: { from: input.client.from, typeOnly: true },
      [input.table.component]: { from: input.table.from, typeOnly: false },
      ...(viewer === undefined
        ? {}
        : {
            [viewer.component]: { from: viewer.from, typeOnly: false },
            [viewer.record]: { from: input.client.from, typeOnly: true },
          }),
      ...(editor === undefined
        ? {}
        : { [editor.component]: { from: editor.from, typeOnly: false } }),
      [input.state.hook]: { from: `./${input.state.module}`, typeOnly: false },
      ...(mayType === undefined
        ? {}
        : { [mayType]: { from: `./${input.state.module}`, typeOnly: true } }),
      ...(related === undefined
        ? {}
        : { [related.type]: { from: `./${input.state.module}`, typeOnly: true } }),
      ...(under === undefined
        ? {}
        : { [under.type]: { from: `./${input.state.module}`, typeOnly: true } }),
    },
  };
};
