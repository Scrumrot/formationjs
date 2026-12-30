import type { ControlKind } from "./bindings.js";
import type {
  ComponentIR,
  ElementNode,
  Expr,
  ImportMap,
  ModuleText,
  SetupBinding,
} from "./component-ir.js";
import type { Diagnostic } from "./diagnostics.js";
import type { FieldNode, FormIR } from "./form-ir.js";
import type { LayoutColumns } from "./layout.js";

/**
 * The seam between "what holds the form's state" and "what draws it".
 *
 * A state adapter (zustand today; formstand, react-hook-form, … later) emits
 * the state module and describes it with a `StateBinding`. A UI adapter (MUI
 * today) builds controls against that description. Neither imports the other,
 * which is the whole point: N state adapters and M UI adapters, not N×M
 * templates.
 *
 * What makes that possible is a fixed contract for the *generated* code, not
 * for the generator: every state adapter must emit hooks returning the handle
 * shapes below, and every UI adapter binds only to those shapes.
 *
 *   field hook (per ControlKind)  (path) → { name, value, error, setValue, onBlur }
 *       `value` is always the control's own type — `string` for text, number,
 *       choice and date controls, `boolean` for a switch. Converting to and
 *       from the stored value (a number, a `Date`, `null` for a cleared
 *       nullable field) is the state adapter's job, because only it knows what
 *       "blank" means in its store.
 *   choice hook                   (path, options) → the same handle
 *   variant hook                  (path) → the same handle, over a union's *branch*:
 *       `value` is the active branch's tag as text ("" when none is chosen),
 *       and `setValue` replaces the whole union with that branch's blank value.
 *   list hook                     (path) → { ids, error, append, remove }
 *   form hook                     (given?, startsAgain?) → { submitting, error, handleSubmit, reset }
 *       `given` only where the form was generated with fields it draws no
 *       control for (`StateAdapterInput.given`): their values, which the
 *       adapter checks and hands over with the form's own. With `startsAgain`
 *       the form is blank as it is drawn and each time `given` comes to hold
 *       something else; without, nothing typed is taken away by either.
 *       The handler given to `handleSubmit` may answer with what a server found
 *       wrong, as `{ path, message }` issues. The state adapter shows each
 *       through the handle of the field at that path, and through the form's
 *       own `error` where it draws nothing at the path. Storing them is its
 *       job for the same reason converting values is: only it knows where its
 *       library keeps an error that validation did not raise.
 *       It is handed a second argument, `() => boolean`: whether the form still
 *       holds what was sent, which is to say it has not been reset since and
 *       its values are the same. An answer that arrives after a reset is about
 *       something the form no longer holds: the adapter shows none of it, and
 *       leaves `submitting` as it is. After a reset `submitting` is false, and
 *       the form can be submitted though the submit before is still out.
 */

export type HookRef = Readonly<{
  name: string;
  /** Type of the hook's `path` parameter, as an exported name. */
  pathType: string;
}>;

export type StateBinding = Readonly<{
  /** The state module, relative to the form folder, without extension. */
  module: string;
  hooks: Readonly<Record<ControlKind, HookRef>>;
  list: HookRef;
  /** The hook that selects a discriminated union's branch. */
  variant: HookRef;
  /** Name of the hook returning the form handle. */
  form: string;
  /** Type of the validated payload `onSubmit` receives. */
  dataType: string;
  /**
   * Name of the function that reads a stored record into the form's working
   * values, which the form handle's `reset` then takes. Exported by the state
   * module and by the form folder's index; for whatever opens the form on a
   * record.
   */
  valuesFrom: string;
  /**
   * Name of the form's values when it is blank, exported from the same two places:
   * for whatever opens the form with some of them filled in.
   */
  initialValues: string;
  /**
   * Type of what `onSubmit` may answer with: nothing, or the issues a server
   * found in what it was sent, which the form then shows beside its fields.
   */
  outcomeType: string;
  /** Type of one `{ value, label }` choice option. */
  optionType: string;
  /**
   * Set where the form has fields whoever draws it gives the values of: the
   * exported type of those values, which the form hook then takes, and the
   * exported function that reads them off a stored record. Absent, every
   * field has a control and the hook takes nothing.
   */
  given?: Readonly<{ type: string; from: string }>;
  /** Where each of the names above is imported from. */
  imports: ImportMap;
  /** What the form folder's `index` re-exports from the state module. */
  publicValues: readonly string[];
  publicTypes: readonly string[];
}>;

/** A file to write, relative to the form's folder. Unformatted — the CLI runs Prettier. */
export type GeneratedFile = Readonly<{
  path: string;
  content: string;
  /**
   * Only draws a screen. Absent on every other file, and absent is the closed answer.
   *
   * A file that draws decides nothing a server holds to: not who is calling,
   * not which records are theirs, not what is stored. That is what a run says
   * of it when somebody has changed it (`Standing` in the CLI's `deliver.ts`).
   * An emitter that says nothing has said the file is not one of these, so a
   * new kind of file is closed until somebody opens it on purpose.
   */
  draws?: true;
}>;

export type StateAdapterInput = Readonly<{
  /** The form, with the fields it holds values for: those that are typed or picked. */
  form: FormIR;
  /**
   * The top-level fields the schema has and `form` does not, because whoever
   * draws the form gives their values. The adapter keeps them out of the
   * working values, checks them with those, and hands them to `onSubmit`
   * with those. What is wrong with one has no control to stand beside, so it
   * is shown as the form's own error, under the field's label. Absent or
   * empty, the module is the one it always was.
   */
  given?: readonly FieldNode[];
  /** Module holding the validator, relative to the form folder, without extension. */
  schemaModule: string;
  /** Exported name of the validator in that module. */
  schemaExport: string;
}>;

export type StateAdapterOutput = Readonly<{
  binding: StateBinding;
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

export type StateAdapter = (input: StateAdapterInput) => StateAdapterOutput;

export type ControlSite = Readonly<{
  kind: ControlKind;
  field: FieldNode;
  /** Evaluates to the field's path at this site. */
  path: Expr;
}>;

/**
 * The kinds of control a field that points at another record is drawn with,
 * where it is not picked: the key is text (a UUID, or text of its own) or a
 * whole number. The same hooks hold it whether it is typed or picked, which
 * is why a pick needs nothing new of a state adapter.
 */
export type PickKind = Extract<ControlKind, "text" | "number">;

export const pickKinds: readonly PickKind[] = ["text", "number"];

/**
 * One use of a bound pick: a field that points at another record, picked from
 * the records there are with a combobox, a box that is typed in to narrow a
 * list of them. `from` evaluates to where those records come from (a
 * `PickFrom`, which the picks' shared code declares: every record there is,
 * or a question asked of whoever has them as somebody types). `clearable`
 * says whether the field can be emptied, for one that may be left out or be
 * null. `noun` is one of the other resource's records as it is said
 * mid-sentence ("patient"), for "No patient found."
 */
export type PickSite = Readonly<{
  kind: PickKind;
  field: FieldNode;
  /** Evaluates to the field's path at this site. */
  path: Expr;
  from: Expr;
  clearable: boolean;
  noun: string;
}>;

/**
 * One section of a form that was given a layout, as a UI adapter is asked to
 * draw it: a title, where it has one, over its fields in so many columns.
 * Which fields those are and in what order is decided before this (see
 * `laidOut`); what is left for a kit is its own heading and its own grid.
 *
 * The columns are the most there are. On a screen too narrow for them a
 * section has fewer, and on a phone one, by whatever the kit already has for
 * that (a breakpoint in MUI's `sx`, Tailwind's prefixes): nothing is measured
 * while the page runs. A cell that is `wide` takes the whole row at every
 * width.
 *
 * A section with no title and one column is never asked for. Its fields are
 * drawn where the form's own are, one under another, as a form with no layout
 * draws all of them.
 */
export type FormSectionSite = Readonly<{
  title?: string;
  columns: LayoutColumns;
  cells: readonly Readonly<{ node: ElementNode; wide: boolean }>[];
}>;

/**
 * A record another one points at, as a line of text: what it is called, and
 * a link to its own page where there is one. `link` evaluates to
 * `{ href, onClick }` or `undefined`, and is a name or a member of one, so
 * that a test of it narrows it where it is read again.
 */
export type PointedSite = Readonly<{ label: Expr; link: Expr }>;

/**
 * What the heading of a column says and does where the list can be put in
 * order of that column. Which columns those are, what a press asks for and
 * what the heading says of itself to assistive technology are decided before
 * this, and are the same under every kit; what is left for a kit is what a
 * heading that can be pressed looks like.
 */
export type TableColumnSort = Readonly<{
  /**
   * Holds where the table was handed something to sort with. Only then is the
   * heading drawn as one that sorts: where it does not hold the heading is
   * the plain one, exactly as a column with no `sort` has it, with nothing to
   * press and no `aria-sort`.
   */
  offered: Expr;
  /** Holds while the rows are in order of this column. */
  active: Expr;
  /** Holds while that order is from the largest. It says something only where `active` holds. */
  descending: Expr;
  /**
   * What the heading's cell carries as `aria-sort`, as text: "ascending" or
   * "descending" while the rows are in order of this column, and "none" while
   * they are not. It is this that says the direction. Whatever a kit draws
   * beside the heading's words says it again for the eye, and is hidden from
   * a screen reader, which would otherwise be told twice.
   */
  direction: Expr;
  /**
   * A callback that takes nothing: what a press of the heading does. It goes
   * on a button inside the heading's cell, so that the keyboard reaches it
   * and presses it as it does any other: a native one, or the library's own
   * where it has one for this (MUI's `TableSortLabel` is a `span` with a
   * button's role and a button's keys).
   */
  press: Expr;
}>;

/** One column of a table: its heading, and what a row shows under it. */
export type TableColumn = Readonly<{
  header: string;
  /** The cell's content, in terms of the row variable. Already text or a number. */
  cell: Expr;
  /** Numbers line up by their last digit, so a kit sets these to the end of the cell. */
  numeric: boolean;
  /** There for a column of paragraphs (`isProse`), which a kit may keep from being squeezed to a word a line. */
  prose?: true;
  /** Given for a column the list can be put in order of. Absent, the heading is its words and nothing else. */
  sort?: TableColumnSort;
  /**
   * Given for a column that may be left out, heading and cells: both are drawn only
   * while this holds. Absent, the column is always there.
   */
  shown?: Expr;
  /**
   * Drawn in the cell in place of `cell`, where given: an element and not a
   * line of text, for a value that is better drawn than written. A field that
   * points at another record is the one: what it shows may be a link.
   */
  content?: ElementNode;
}>;

/** Which of a row's buttons are offered by what its record says, and not to everyone alike. */
export type ByRecord = Readonly<{ edit?: true; remove?: true }>;

/**
 * A table of records, as a UI adapter is asked to draw it. Which fields are
 * columns and how a value becomes text is decided before this (see
 * `assembleListTable`); what is left for a kit is its own table markup.
 */
export type TableSite = Readonly<{
  /** The table's accessible name: what it is a table of. */
  label: string;
  columns: readonly TableColumn[];
  /** The array of records. */
  rows: Expr;
  /** Name each record is bound to while its row is drawn; `cell` and `key` refer to it. */
  row: string;
  /** Stable per record. */
  key: Expr;
  /**
   * A button for each row, per action. `handler` is an optional callback: the
   * button is drawn only where it is defined and calls it with the row's
   * record, and the column of buttons is drawn only where any is. `offered`,
   * where given, is asked of the row's own record as well: a row it does not
   * hold for has no such button, and the column stays.
   */
  actions: readonly Readonly<{ label: string; handler: Expr; offered?: Expr }>[];
  /**
   * Given, every row's button is disabled while this holds, in the kit's own
   * way of disabling one: drawn, and not to be pressed. For rows that are
   * not yet the answer to what was asked (`ListTableInput.held`). Absent,
   * the buttons take no such prop and the markup is what it is without.
   */
  withheld?: Expr;
  /** Text shown in place of the rows when there are none. */
  empty: Expr;
  /**
   * How many columns the cell that holds `empty` stands across, given where a column
   * may be left out (`TableColumn.shown`). Absent, it is every column there is.
   */
  span?: Expr;
}>;

/**
 * One part of a record read on its own. Three, because a record is made of
 * three things: values that each have a line, groups of those, and lists.
 * And one that is any of the three drawn on a condition, for a record that
 * leaves out what is blank.
 */
export type DetailsPart =
  /** Fields one under another, each a name and the one line of text it holds. */
  | Readonly<{
      kind: "entries";
      /**
       * `content`, where given, is drawn in place of `value`, as a table's
       * column's is. `present`, where given, is when the entry is drawn at
       * all, its term with its value: both read a value that is there.
       */
      entries: readonly Readonly<{
        term: string;
        value: Expr;
        content?: ElementNode;
        present?: Expr;
      }>[];
    }>
  /**
   * A group of the record's: its name over what is in it. `present` is given
   * for a group the schema lets be absent, and where it does not hold the
   * site's `absent` stands under the name in place of the parts.
   */
  | Readonly<{
      kind: "group";
      heading: string;
      present?: Expr;
      parts: readonly DetailsPart[];
    }>
  /**
   * A list of the record's: its name over its items, in the order they are
   * held in. `items` is always an array (one that may be absent has already
   * been read as an empty one), and where it is empty the site's `none`
   * stands under the name. An item is a line of text or is parts of its own,
   * which refer to it by `item`.
   *
   * `filled` is `true` for one that is only drawn where it holds something,
   * so that nothing has to stand for its being empty. `present`, on an item's
   * parts, is given where every one of them may be left out: where it does
   * not hold, the site's `absent` stands for the item, which is then still
   * one of them and still has its number.
   */
  | Readonly<{
      kind: "list";
      heading: string;
      items: Expr;
      filled?: true;
      /** Name each item is bound to while it is drawn. */
      item: string;
      /** Name its position is bound to: the only thing that tells two items apart. */
      index: string;
      each:
        | Readonly<{ kind: "value"; value: Expr }>
        | Readonly<{ kind: "parts"; parts: readonly DetailsPart[]; present?: Expr }>;
    }>
  /** A part that is drawn only where `present` holds, and nothing in its place where it does not. */
  | Readonly<{ kind: "held"; present: Expr; part: DetailsPart }>;

/**
 * One record read on its own, as a UI adapter is asked to draw it. Which
 * fields are shown, in what order and as what text is decided before this
 * (see `assembleDetails`); what is left for a kit is how a name and its value
 * sit together, and what a group and a list look like.
 */
export type DetailsSite = Readonly<{
  parts: readonly DetailsPart[];
  /** What stands where a group is not there. A value that is not there already says so in its own text. */
  absent: string;
  /** What stands where a list has nothing in it. */
  none: string;
  /**
   * Given for a record every part of which may be left out: whether all of
   * them are, and what is said where so. A record with nothing in
   * it would otherwise be a heading over nothing, which reads as a page that
   * did not load.
   */
  blank?: Readonly<{ when: Expr; words: string }>;
}>;

/**
 * How one field a list can be narrowed by is asked for. Three, because that
 * is how many ways there are to say "exactly this": typed, typed as a number,
 * or picked from the values the schema lists. True-or-false is the third,
 * with two to pick from.
 */
export type ListFilterControl =
  | Readonly<{ kind: "text" }>
  | Readonly<{ kind: "number" }>
  | Readonly<{
      kind: "choice";
      /** `value` is what the control holds while the option is picked, as text. */
      options: readonly Readonly<{ value: string; label: string }>[];
    }>;

/**
 * What the two ends of a range a list can be narrowed to are, as the routes
 * read them: a whole number, a number that may have a fraction, a day, or a
 * point in time. It decides how the state reads what an end's control holds,
 * and which control that is (`ListRangeControl`).
 *
 * The four a resource's ranges come in, said again here because this package
 * is below the one that decides them and may not ask it. The two are held
 * together where they meet: a resource's range is handed to a page as one of
 * these, and a fifth kind there is a line that stops compiling.
 */
export type ListRangeKind = "integer" | "number" | "date" | "instant";

/**
 * How one end of a range is asked for. Three, and not the four kinds of
 * range: a point in time is asked for by its day, as a day is. Whoever narrows
 * a list to what was made since Monday picks Monday, and what time of day
 * that comes to is the state's to work out.
 *
 * - `whole`: typed, a whole number.
 * - `decimal`: typed, a number that may have a fraction.
 * - `day`: picked, from the browser's own date control. Its value is the
 *   day's ISO text (`2030-01-21`) or nothing, whatever it shows. `first` and
 *   `last` are the earliest and the latest day there is to ask about, as that
 *   text, for the control's own `min` and `max`. Left without them a browser
 *   lets the year run to six digits, which is a day no route reads; the state
 *   refuses one all the same, since a limit on a control is advice to the
 *   browser and not a check.
 */
export type ListRangeControl =
  | Readonly<{ kind: "whole" }>
  | Readonly<{ kind: "decimal" }>
  | Readonly<{ kind: "day"; first: string; last: string }>;

/**
 * One range a list page narrows its list to, as its state holds it: the
 * field, what its ends are, and the two names its ends go by. Those names are
 * the routes' own parameters (`total.from`, `total.to`), handed over by
 * whoever knows the routes. They are read from here and never put together
 * from the field's name, which is whatever its schema called it.
 */
export type ListPageRangeBinding = Readonly<{
  /** The field a record is held to. */
  name: string;
  kind: ListRangeKind;
  /** The name of the end that holds the least a record may hold. */
  from: string;
  /** The name of the end that holds the most. */
  to: string;
}>;

/**
 * What a list page's own state module exports, for the component that draws
 * the page. The state is the framework's to write (it is hooks), the markup is
 * the UI kit's, and this is all either knows of the other.
 */
export type ListPageBinding = Readonly<{
  /** The state module, relative to the page's file, without extension. */
  module: string;
  /** Name of the hook that returns the page's handle. */
  hook: string;
  /**
   * Exported type of what whoever is looking may be allowed. Absent where the
   * page has no button to withhold.
   */
  mayType?: string;
  /**
   * Which of its parts the page has, decided once from what the resource can
   * do and read by both halves: the state has no `create` to call where this
   * says there is none, and the markup must not draw a button for one.
   * `export` is the list as a file: the handle has `exportList` where it holds.
   * `import` is a file of records taken in: the handle then has `importFile`,
   * `picker`, `picked`, `importing`, `imported` and `dismissImport`. It holds
   * only where `create` does, since what it does is create.
   */
  can: Readonly<{
    create: boolean;
    edit: boolean;
    remove: boolean;
    export: boolean;
    import: boolean;
  }>;
  /**
   * Set where what may be edited or removed is asked of each record: the
   * page's handle then has `mayEdit`, `mayRemove` or both, for the table.
   */
  byRecord?: ByRecord;
  /**
   * The fields the state holds a control's text for, in the order it was
   * given them: the page's handle has one under `narrowing` for each, and
   * the markup must not draw a control for any other. Empty where the list
   * cannot be narrowed.
   */
  filters: readonly string[];
  /**
   * The ranges the state holds two controls' text for, in the order it was
   * given them. The name of each end is also where the page's handle keeps
   * that end, under `narrowing` beside the fields of `filters`: what it
   * holds, what to call when that changes, and what is wrong with it. The
   * markup must not draw a control for an end that is not here. Empty where
   * the list cannot be narrowed to a range.
   */
  ranges: readonly ListPageRangeBinding[];
  /**
   * The names under `narrowing` whose controls are folded away, behind a
   * button (`foldedListFilters`): a field's own name, and both ends of a
   * range. Where there are any, the page's handle has `more`: whether they
   * are drawn (`open`), what to call to draw them or fold them away
   * (`toggle`), and the button's words (`label`). Absent or empty where
   * every control is on the row, and the handle then has no `more`.
   */
  folded?: readonly string[];
  /**
   * Whether the state holds what the list is in order of. Where it does, the
   * page's handle has `sort` (what the list was asked for in order of, or
   * `undefined`) and `sortBy` (what a column's heading calls with its field's
   * name), and the table is handed both. Where it does not, the handle has
   * neither and the markup must hand the table neither.
   */
  sorts: boolean;
  /** Whether the state can hold one record up to be read on its own. */
  details: boolean;
  /**
   * Set where the page's handle has `held`: whether the rows it hands the
   * table are what a cache held for the question, and not yet what the
   * routes answered the page with. The table is handed it where it takes
   * one (`ListPageInput.table.held`), and disables what acts on a row
   * while it holds. Absent, the handle has none and the markup must hand the
   * table none: a page that asks the client itself has no rows but the ones
   * it was answered with.
   */
  held?: true;
  /**
   * Set where the page follows its list, and its handle then has `news`:
   * `said`, text that is empty while there is nothing to say, and `again`,
   * which asks for the list. Absent, the handle has none and the markup must
   * draw none.
   */
  news?: true;
  /**
   * Given where the resource's records point at other resources' and the
   * state asks those about them. The page then takes `related` (of `type`,
   * exported by the state module) and hands it to the state; the page's
   * handle has `related`, for the table and the record in view, and where
   * `choices` holds, `choices`, for the form: where each field that points
   * is picked from (a `PickFrom`, or `undefined` for a key that is typed).
   * Absent, the page takes and hands on neither.
   */
  related?: Readonly<{ type: string; choices: boolean }>;
  /**
   * Set where another resource's page for one record draws this page under that
   * record, held to the records that point at it. The page then takes `under` (of
   * `type`, exported by the state module) and hands it to the state; the page's
   * handle has `heldBy`, the name of the field it is held by, one of `fields`, and
   * `undefined` where it is a page of its own. What the page leaves out while it is
   * held is asked of that. Absent, neither.
   */
  under?: Readonly<{ type: string; fields: readonly string[] }>;
  /**
   * Set where `can.create` holds only while the page is under another record: the
   * handle's `create` is `undefined` at any other time, whoever is looking. For
   * whoever says what a viewer may do, who has nothing to say of it there.
   */
  createsUnder?: true;
}>;

/**
 * One end of a range, as a UI adapter is asked to draw its control. What it
 * is called and what it is bound to are decided before this, and are the same
 * under every kit.
 */
export type ListRangeEndSite = Readonly<{
  /**
   * What the control is called, on its own: the field and which end of it
   * ("Total from"). It is the control's whole accessible name, so that one
   * reached without its group, by its label or from a list of the page's
   * form controls, still says what it is the least or the most of.
   */
  label: string;
  /** What the control holds, as text: "" where the list is not narrowed by this end. */
  value: Expr;
  /** A callback that takes what the control now holds, as text. */
  change: Expr;
  /**
   * What is wrong with what the control holds, as text, or `undefined`. Every
   * end has one, since every end can hold something the routes would refuse.
   * It is said beside the control, tied to it (`aria-describedby`, or the
   * kit's own helper text), and the control is marked invalid while it stands.
   */
  error: Expr;
}>;

/**
 * The two controls a list is narrowed to a range of one field with, as a UI
 * adapter is asked to draw them: side by side, the least first, as one group
 * that assistive technology is told of by the field's name (`role="group"`
 * with a label, or a `fieldset` with its `legend`).
 */
export type ListRangeSite = Readonly<{
  /** What the pair is a range of, as a person reads it: the group's name. */
  label: string;
  control: ListRangeControl;
  from: ListRangeEndSite;
  to: ListRangeEndSite;
}>;

/**
 * A page of one resource's records, as a UI adapter is asked to draw it. What
 * each part does is decided before this (see `assembleListPage`) and arrives
 * as expressions over the page's handle; what is left for a kit is its own
 * heading, banner, buttons and dialogs.
 */
/** One control over a list that narrows it to the records that hold a value. */
export type ListFilterSite = Readonly<{
  /** The field's own name: stable, and unique among these. For an `id`. */
  name: string;
  label: string;
  control: ListFilterControl;
  /** What the control holds, as text: "" where the list is not narrowed by it. */
  value: Expr;
  /** A callback that takes what the control now holds, as text. */
  change: Expr;
  /**
   * What is wrong with what the control holds, as text, or `undefined`.
   * Given only for a control that can hold something wrong: a number.
   */
  error?: Expr;
  /**
   * Given for a field whose value is another record's key: the control that
   * picks that record by what it is called, already an element (`listPick`),
   * and what it picks from, which is `undefined` where there is nothing to
   * pick from (the page was handed no client for the records, or they were
   * refused). Drawn in place of `control` where there is. Where there is not,
   * `control` is drawn if `typed` holds, and otherwise nothing: a box for a
   * uuid is one nobody can use.
   */
  pick?: Readonly<{ drawn: ElementNode; from: Expr; typed: boolean }>;
  /** Given for a control that may be left out: it is drawn only while this holds. */
  shown?: Expr;
}>;

export type ListPageSite = Readonly<{
  /** The page's heading: what it is a page of. */
  title: string;
  /**
   * Given where the page may be drawn under another record, on that record's page:
   * holds while it is. The heading is then a level further in, an `h2` under that
   * page's `h1`, and quieter than one. Absent, it is always an `h1`.
   */
  held?: Expr;
  /**
   * A prefix no other component's markup uses, for a kit that has to name a
   * dialog by pointing at its title's `id`. Fixed text and not `useId`: the
   * one clash it allows is the same page twice on one screen.
   */
  id: string;
  /** What went wrong with the list, as text; `undefined` while nothing has. */
  problem: Expr;
  /** Loads the list again. The one thing to do about a problem, so its button goes with it. */
  reload: Expr;
  /**
   * The button that opens the form on nothing. `handler` is `undefined` for
   * someone who may not: the button is drawn only where it is defined. Absent
   * where the resource cannot be created at all.
   */
  create?: Readonly<{ label: string; handler: Expr }>;
  /**
   * The button that asks for the list as a file, as it is narrowed and in the
   * order it is in, and hands it to the browser to save. Drawn before
   * `create`, and less loud than it: it changes nothing. Whatever is said of
   * it afterwards (a refusal, a file that holds fewer records than the list
   * has) is said in `problem`. Absent where the client cannot ask for one.
   */
  export?: Readonly<{ label: string; handler: Expr }>;
  /**
   * The button that takes in a file of records, drawn beside `export` and as
   * it is drawn, before `create`. Absent where the client cannot send one or
   * the page cannot create.
   *
   * - `handler` opens the browser's own file picker. It is `undefined` for
   *   someone who may not create: the button and the picker are drawn only
   *   where it is defined, as `create`'s is.
   * - `picker` is what the picker is bound to (`ref`): a file input that is
   *   never shown, which takes `accept` and nothing else of the kit's. It
   *   calls `picked` with its change event.
   * - `sending` is true while a file is on its way. The button is disabled
   *   then and says `busyLabel` in place of `label`.
   * - `outcome` is what came of the last file, or `undefined`: an object of
   *   `stored` (true where records were stored, a notice and no error),
   *   `said` (a sentence) and `issues` (one line for each issue shown, in
   *   order; empty for an outcome that has none). It stays until `dismiss`
   *   is called, or another file is picked. It is drawn as the problem
   *   banner is, over the list, and is read out as it appears: the kit's own
   *   alert where `stored` does not hold, and a status where it does.
   */
  import?: Readonly<{
    label: string;
    busyLabel: string;
    accept: string;
    handler: Expr;
    picker: Expr;
    picked: Expr;
    sending: Expr;
    outcome: Expr;
    dismiss: Expr;
  }>;
  /**
   * The controls the list is narrowed with, over the table. Nothing is asked
   * for as they change: `apply` asks for the list as they now stand, and is
   * what the group does when it is submitted, so that Enter in any of them
   * asks. It takes the submit event itself and stops the browser sending the
   * form anywhere. `clear` empties them and asks for everything; it is
   * `undefined` while there is nothing to clear, and its button is drawn
   * disabled then and not left out. Absent where the list cannot be narrowed.
   *
   * `fields` narrow to the records that hold exactly a value, and `ranges` to
   * those that hold one between two. Either may be empty, and not both.
   */
  filters?: Readonly<{
    fields: readonly ListFilterSite[];
    /** Given where every one of the controls may be left out: the whole group is drawn only while this holds. */
    shown?: Expr;
    /**
     * Drawn after `fields`, each as one group of two controls: the least a
     * record may hold, then the most. Either end may be left empty.
     */
    ranges: readonly ListRangeSite[];
    apply: Expr;
    clear: Expr;
    /**
     * Given where there are more controls than one row holds
     * (`foldedListFilters`): the rest, which are in neither `fields` nor
     * `ranges` and are drawn under the row, in the same form, only while
     * `open` holds. A button beside Apply and Clear draws them and folds
     * them away. It calls `toggle`, says `label` (text: "More filters",
     * with how many of them hold something, or "Fewer filters") and carries
     * `aria-expanded`. They come straight after it in the document, so the
     * keyboard goes from the button into what it opened. Its fields are
     * drawn first and its ranges after them, as the row's are. A range's
     * place among the ranges, where a kit makes an id of it, goes on from
     * the row's.
     */
    more?: Readonly<{
      fields: readonly ListFilterSite[];
      ranges: readonly ListRangeSite[];
      open: Expr;
      toggle: Expr;
      label: Expr;
    }>;
  }>;
  /**
   * What there is that is not in view, for a page that follows its list:
   * `said` is text ("2 new"), and empty most of the time. Drawn as a line over
   * the table, with the button that asks for the list (`again`, called
   * `label`) beside it.
   *
   * The line is there from the first paint and takes the same room whether or
   * not it says anything: it changes when somebody else writes, and a table
   * that moved down then would move under whoever is about to press a row's
   * button. Its text is a live region for the same two reasons
   * (`aria-live="polite"`, `aria-atomic="true"`): nobody is interrupted by
   * it, and what is put in an element that was already there is what is read
   * out. It is that and not `role="status"`, which says the same, because the
   * page has one status, the pager's, and a created project's own test asks
   * for it by that role. The button is always drawn too: one
   * that went when it was pressed would take the keyboard's place with it.
   */
  news?: Readonly<{ said: Expr; again: Expr; label: string }>;
  /** The table of records, already an element. */
  table: ElementNode;
  /**
   * Paging. `range` is text ("26 to 50 of 312", or empty); `previous` and
   * `next` are callbacks that are `undefined` where there is no such page, and
   * a button with nowhere to go is drawn disabled and not left out, so the
   * other one does not move under the pointer.
   */
  pager: Readonly<{ range: Expr; previous: Expr; next: Expr }>;
  /**
   * The dialog the form is shown in. `form` is the form's element, with its
   * own submit and cancel buttons: the dialog draws a title and no buttons.
   * Absent where the resource can be neither created nor changed.
   *
   * `columns` is the most columns the form lays its fields out in, given
   * where that is more than one: the dialog is then wider than the one a
   * column of fields is read in, by the kit's own next sizes.
   */
  editor?: Readonly<{
    open: Expr;
    title: Expr;
    close: Expr;
    form: ElementNode;
    columns?: 2 | 3;
  }>;
  /**
   * The dialog one record is read in. `body` is the record, already an
   * element, and is nothing while no record has been opened. `edit` is a
   * callback that opens the form on the record in view; it is `undefined` for
   * someone who may not, and its button is drawn only where it is defined.
   * Absent where no component for one record was written.
   */
  details?: Readonly<{
    open: Expr;
    title: string;
    close: Expr;
    edit?: Expr;
    body: ElementNode;
  }>;
  /**
   * The question asked before a record is removed. Absent where the resource
   * cannot be removed.
   */
  removal?: Readonly<{
    open: Expr;
    title: string;
    warning: string;
    cancel: Expr;
    confirm: Expr;
  }>;
}>;

/**
 * What the state module of a page for one record exports, for the component
 * that draws the page. As a list page's binding is, and smaller: but for the
 * moves of a record's state, the page has nothing a viewer may be allowed or
 * refused, so there is nothing to decide between the two halves but their
 * names.
 */
export type DetailsPageBinding = Readonly<{
  /** The state module, relative to the page's file, without extension. */
  module: string;
  /** Name of the hook that returns the page's handle. */
  hook: string;
  /**
   * As a list page's: the exported type of what the page takes for the
   * records its record points at, which it hands to the state, and whose
   * answers (the handle's `related`) it hands to the record. Absent, neither.
   */
  related?: Readonly<{ type: string }>;
  /**
   * Set where the record has a state with moves and the page makes them: the
   * exported type of what the page takes for which of them whoever is
   * looking may make (`may`), which it hands to the state. The handle then
   * has `moves` (a list, each with `word`, `label` and `make`), `moving` (the
   * word a move is under way to), `busy` (whether a press would ask
   * nothing), `moved` and `unmoved` (what came of the last move, as text),
   * and `said` (a ref for the element that says either). Absent, the page
   * draws a record and nothing to do with it.
   */
  moves?: Readonly<{ mayType: string }>;
}>;

/**
 * A page for one record, as a UI adapter is asked to draw it. The record is
 * already an element (the component that draws one anywhere), and what is
 * left for a kit is what goes round it: a way back, a heading, and what
 * stands in the record's place while it is on its way or did not arrive.
 */
export type DetailsPageSite = Readonly<{
  /** The page's heading: what it is a page of one of. */
  title: string;
  /**
   * The link back to the list, drawn only where `given` holds: the page may
   * be drawn by something with no list to go back to. A link and not a
   * button, since it leads to an address: `href` is that address, and
   * `follow` is what a click on it does, handed the click itself.
   */
  back: Readonly<{ label: string; given: Expr; href: Expr; follow: Expr }>;
  /** `shown` holds while the record is on its way, and `label` says so. */
  loading: Readonly<{ shown: Expr; label: string }>;
  /** What is said in place of the record, as text; `undefined` where there is nothing to say. */
  problem: Expr;
  /** Asks for the record again. The one thing to do about a problem, so its button goes with it. */
  reload: Expr;
  /** The record, already an element: nothing until it has arrived. */
  body: ElementNode;
  /**
   * What is drawn under the record, after its moves: the lists of the records that
   * point at it. Already an element, and nothing until the record has arrived or
   * where the page was handed nothing to draw. Absent for a page that takes none.
   */
  under?: ElementNode;
  /**
   * The moves the record's state allows, drawn under the record as one
   * button each. Absent for a resource whose records have no such state, and
   * the page is then what it was.
   *
   * A kit draws three things for it, each only while there is something to
   * draw: what a move that was made says (`made`, in an element with
   * `role="status"`), what is said of one that was not (`refused`, in one
   * with `role="alert"`), and the group of buttons, which has `label` for
   * its accessible name and is not drawn at all where `items` is empty. An
   * empty group would be a name with nothing under it.
   *
   * Both sentences take `said` as their `ref` and `tabIndex={-1}`. The
   * button that was pressed is drawn for the word the record held, and is
   * gone once the record holds another: the page's state then puts focus on
   * whichever sentence is drawn, so that a keyboard is not sent back to the
   * top of the document.
   */
  moves?: Readonly<{
    /** What the group is called, in words: `Move to`. */
    label: string;
    /**
     * An id no other element of the page has, for the group to be named by
     * the element that holds its label. Fixed text and not `useId`, as a
     * list page's is: the one clash it allows is the same page twice on one
     * screen.
     */
    id: string;
    /**
     * The moves there are now, as a list. Each has `word` (text, and its
     * key), `label` (what its button says) and `make` (what a press calls).
     */
    items: Expr;
    /** The word a move is under way to, or `undefined`: its button says so. */
    moving: Expr;
    /** Whether every button is disabled: a press would ask nothing. */
    busy: Expr;
    /** What a move that was made says, as text; `undefined` where none was. */
    made: Expr;
    /** What is said of a move that was not made, as text; `undefined` where there is nothing to say. */
    refused: Expr;
    /** The ref of whichever of the two sentences is drawn. */
    said: Expr;
  }>;
}>;

/**
 * What the hook of a stream tells its component: the names it is asked with, and which
 * of the parts there are to draw.
 */
export type StreamBinding = Readonly<{
  /** Module the hook lives in, relative to the component. */
  module: string;
  hook: string;
  /** Exported type of the record the stream is under: the field that points at it, and its key. */
  underType: string;
  /** Exported type of what whoever is looking may do. Absent where nothing is made here. */
  mayType?: string;
  /** Set where its records point at others: the exported type of `related`, and whether the form picks any. */
  related?: Readonly<{ type: string; choices: boolean }>;
  /** Set where it may be held by one of several fields: the handle then has `heldBy`. */
  heldBy?: true;
  /** Set where the form is handed its record under some of those fields and not under the others: `given` may then be `undefined`. */
  sometimes?: true;
}>;

/**
 * The records that point at one other, drawn as they come: oldest first, the newest at
 * the foot, in a box of its own height that scrolls.
 */
export type StreamSite = Readonly<{
  /** The heading, an `h2` since this is a part of another record's page, and the name of the log. */
  title: string;
  /**
   * Why nothing new is shown just now, as text, and `undefined` while there is nothing
   * to say. `again` is defined where it is over until somebody asks: a button
   * (`label`) then goes with it.
   */
  standing: Readonly<{ said: Expr; again: Expr; label: string }>;
  /** Why the earlier ones could not be had, as text or `undefined`, and what asks again. */
  problem: Expr;
  reload: Expr;
  /**
   * What asks for the page before the first record held, and `undefined` where there is
   * none. The button is over the box and not in it, and is never disabled: a button
   * that is takes the keyboard's place on the page with it.
   */
  earlier: Readonly<{ handler: Expr; label: Expr }>;
  loading: Readonly<{ shown: Expr; label: string }>;
  empty: Readonly<{ shown: Expr; words: string }>;
  /**
   * The box itself: a `log`, bounded in height, that the keyboard can scroll. `box`
   * is its ref and `scrolled` its scroll handler. The browser's own scroll anchoring
   * is to be off in it, since the hook keeps the place.
   */
  log: Readonly<{ box: Expr; scrolled: Expr; busy: Expr }>;
  records: Expr;
  /** The name each record is bound to in what follows, and its key as an expression. */
  record: string;
  key: Expr;
  /** Holds for a record that is the viewer's own, which is set apart. */
  mine?: Expr;
  /** Who made it, as text. */
  who?: Expr;
  /** When: as the record holds it, and as it is read. */
  when: Readonly<{ stored: Expr; shown: Expr }>;
  /** Its own words, as they were written: its line breaks are kept. */
  lead?: Readonly<{ text: Expr; present?: Expr }>;
  /** The rest of what it holds. */
  body?: ElementNode;
  /**
   * The form a record is made with, under the box and always open, where `given` holds.
   * `box` is the ref of what it is in: the hook puts the keyboard back there once one
   * was sent.
   */
  form?: Readonly<{ given: Expr; label: string; box: Expr; body: ElementNode }>;
}>;

export type UiAdapter = Readonly<{
  /** Where every tag this adapter emits is imported from. */
  imports: ImportMap;
  /** Name of the bound control component for each kind. */
  controlNames: Readonly<Record<ControlKind, string>>;
  /** The bound controls, for the kinds this form actually uses. */
  controls: (kinds: readonly ControlKind[], state: StateBinding) => readonly ComponentIR[];
  /** One use of a bound control. */
  control: (site: ControlSite) => ElementNode;
  /** Name of the bound pick for each kind: the combobox a field that points at a record is drawn with, where it is handed what to pick from. */
  pickNames: Readonly<Record<PickKind, string>>;
  /**
   * The bound picks, for the kinds this form picks a record with. Bound to
   * the hook of their kind, as the control beside them is: a pick holds the
   * key as text, as the field's own control does, and nothing else.
   */
  picks: (kinds: readonly PickKind[], state: StateBinding) => readonly ComponentIR[];
  /**
   * What the picks share, written once at the head of the module they are in
   * and only where the form picks anything: the type of where a pick's
   * records come from (`PickFrom`, which the form's own `choices` prop is
   * typed by and imports), and the hook that does what a pick does whatever
   * it looks like.
   */
  pickShared: readonly ModuleText[];
  /** One use of a bound pick. */
  pick: (site: PickSite) => ElementNode;
  /**
   * The pick a list is narrowed with: the combobox `picks` draws, bound to what it
   * is handed (`held`) and not to a form, and drawn as the controls over a list are.
   * Its props are `label`, `held` (the control's handle: `value`, `setValue` and
   * `error`), `from` (a `PickFrom`) and `noun`. Written, under the name given, with
   * `pickShared` in a module of its own beside the page.
   */
  listPick: (name: string) => ComponentIR;
  /** A record another one points at: its label, a link where there is one. */
  pointed: (site: PointedSite) => ElementNode;
  /** Chrome around a nested object's fields. */
  section: (args: Readonly<{ field: FieldNode; children: readonly ElementNode[] }>) => ElementNode;
  /** One section of a form that was given a layout: its title, and its fields in columns. */
  formSection: (site: FormSectionSite) => ElementNode;
  /** Chrome around a list: heading, rows with a remove control, the add control. */
  list: (
    args: Readonly<{
      field: FieldNode;
      rowLabel: string;
      /** Evaluates to the list handle. */
      handle: Expr;
      /** Name the row position is bound to inside `row`. */
      index: string;
      row: readonly ElementNode[];
    }>,
  ) => ElementNode;
  /**
   * `const`s a union's component declares before its markup, beside the variant
   * handle. A kit whose inputs label themselves needs none; one that has the
   * author wire a label to its control needs an id to wire them with, and an
   * id has to come from a hook, which `variants` (markup only) cannot call.
   */
  variantSetup: readonly SetupBinding[];
  /**
   * A discriminated union: the control that picks a branch, then each branch's
   * fields, shown only while that branch is the active one.
   */
  variants: (
    args: Readonly<{
      field: FieldNode;
      /** Evaluates to the variant handle. */
      handle: Expr;
      branches: readonly Readonly<{
        tag: string | number;
        label: string;
        children: readonly ElementNode[];
      }>[];
    }>,
  ) => ElementNode;
  /**
   * The form element, the form-level error, and the submit control. Beside
   * that one, a cancel control, drawn only where `onCancel` is defined: a
   * form on a page of its own has nothing to cancel to, one in a dialog does.
   */
  form: (
    args: Readonly<{
      handle: Expr;
      onSubmit: Expr;
      submitLabel: Expr;
      /** An optional callback: `undefined` where the form was given none. */
      onCancel: Expr;
      children: readonly ElementNode[];
    }>,
  ) => ElementNode;
  /** What to leave where a field has no control. Never nothing — see FormIR's `unsupported`. */
  unbound: (args: Readonly<{ field: FieldNode; reason: string }>) => ElementNode;
  /** A table of records: a heading row, a row for each record, a button for each action. */
  table: (site: TableSite) => ElementNode;
  /** One record read on its own: each field's name beside its value, groups and lists under their own names. */
  details: (site: DetailsSite) => ElementNode;
  /** A page of records: heading, what narrows the list, what went wrong, the table, paging, and the dialogs over it. */
  listPage: (site: ListPageSite) => ElementNode;
  /** The records that point at one, as a stream: each new one under the last, and the form under them. */
  stream: (site: StreamSite) => ElementNode;
  /** A page for one record: a way back to the list, a heading, and the record or what is said in place of it. */
  detailsPage: (site: DetailsPageSite) => ElementNode;
}>;
