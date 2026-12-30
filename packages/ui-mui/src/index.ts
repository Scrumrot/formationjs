import type {
  ComponentIR,
  ControlKind,
  DetailsPageSite,
  DetailsPart,
  DetailsSite,
  ElementNode,
  Expr,
  FieldNode,
  ImportMap,
  ListPageSite,
  ListRangeControl,
  ListRangeEndSite,
  ListRangeSite,
  ModuleText,
  PickKind,
  PropBinding,
  StateBinding,
  TableColumn,
  TableSite,
  UiAdapter,
} from "@formationjs/core";
import {
  arrow,
  binary,
  call,
  cond,
  element,
  eventProp,
  exprNode,
  exprProp,
  fragment,
  isDefined,
  lit,
  member,
  mustBeFilled,
  object,
  raw,
  ref,
  slotProp,
  staticProp,
  text,
  undefinedExpr,
  when,
} from "@formationjs/core";
import {
  PICK_IMPORTS,
  PICK_SAID,
  PICK_SAYS,
  PICK_SHARED,
  bind,
  controlNames,
  controlProps,
  controlSite,
  field,
  listPickProps,
  listPickSetup,
  pick,
  pickNames,
  pickProps,
  pickSetup,
  pickSite,
  unbound,
} from "@formationjs/ui-kit";

export { MUI_THEME_EXPORT, emitMuiTheme } from "./theme.js";

/**
 * The Material UI adapter: which MUI component draws each kind of field, and
 * the chrome around sections, lists and the form itself.
 *
 * It knows nothing about zustand. Controls bind to the handle shapes in
 * `@formationjs/core`'s adapter contract, so the same output works over any
 * state adapter that honors it. What a control is called and which props it
 * takes is not MUI's to decide either: that comes from `@formationjs/ui-kit`,
 * and is the same under every UI kit.
 */

/**
 * The majors this adapter is verified against (examples/golden typechecks
 * generated output against each one's real declarations). MUI published no
 * major 8 — 7.x is followed directly by 9.
 */
export type MuiMajor = 7 | 9;

export const muiMajors: readonly MuiMajor[] = [7, 9];

const MUI = "@mui/material";

const TAGS: readonly string[] = [
  "Alert",
  "Autocomplete",
  "Box",
  "Button",
  "Dialog",
  "DialogActions",
  "DialogContent",
  "DialogContentText",
  "DialogTitle",
  "FormControl",
  "FormControlLabel",
  "FormHelperText",
  "Link",
  "MenuItem",
  "Paper",
  "Stack",
  "Switch",
  "Table",
  "TableBody",
  "TableCell",
  "TableContainer",
  "TableHead",
  "TableRow",
  "TableSortLabel",
  "TextField",
  "Typography",
];

const imports: ImportMap = {
  ...Object.fromEntries(TAGS.map((tag) => [tag, { from: MUI, typeOnly: false }])),
  PaperProps: { from: MUI, typeOnly: true },
  createContext: { from: "react", typeOnly: false },
  useContext: { from: "react", typeOnly: false },
  ...PICK_IMPORTS,
};

/** Error first, then the description: one helper slot, and the problem outranks the hint. */
const helper = binary("??", member(field, "error"), ref("description"));

/**
 * The props every `TextField`-based control shares. Enumerated one by one
 * rather than spread from a helper: it keeps the generated file free of an
 * adapter layer to maintain, and it means a printer that cannot spread
 * (Angular) needs nothing special from this adapter.
 */
const textFieldProps = (help: Expr = helper): readonly PropBinding[] => [
  staticProp("fullWidth"),
  exprProp("name", member(field, "name")),
  exprProp("label", ref("label")),
  exprProp("required", ref("required")),
  exprProp("value", member(field, "value")),
  exprProp("error", isDefined(member(field, "error"))),
  exprProp("helperText", help),
  eventProp(
    "change",
    arrow(
      ["event"],
      call(member(field, "setValue"), [member(member(ref("event"), "target"), "value")]),
    ),
  ),
  eventProp("blur", member(field, "onBlur")),
];

const textControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.text,
  props: controlProps.text(state),
  setup: bind(state.hooks.text.name),
  root: element("TextField", [
    ...textFieldProps(),
    exprProp("type", ref("type")),
    exprProp("multiline", ref("multiline")),
    staticProp("minRows", 3),
  ]),
});

const numberControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.number,
  props: controlProps.number(state),
  setup: bind(state.hooks.number.name),
  // A text input, not type="number": the browser reports "" for a half-typed
  // number, which would erase "1." and "-" as they are typed. `inputMode`
  // still brings up the numeric keypad on touch devices.
  root: element("TextField", [
    ...textFieldProps(),
    exprProp("slotProps", object({ htmlInput: object({ inputMode: ref("inputMode") }) })),
  ]),
});

const dateControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.date,
  props: controlProps.date(state),
  setup: bind(state.hooks.date.name),
  root: element("TextField", [
    ...textFieldProps(),
    exprProp("type", ref("type")),
    // A native date input always shows its "mm/dd/yyyy" mask, so a resting
    // label would be printed on top of it.
    exprProp("slotProps", object({ inputLabel: object({ shrink: lit(true) }) })),
  ]),
});

const choiceControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.choice,
  props: controlProps.choice(state),
  setup: bind(state.hooks.choice.name, [ref("options")]),
  root: element(
    "TextField",
    [staticProp("select"), ...textFieldProps()],
    [
      when(
        ref("clearable"),
        element("MenuItem", [staticProp("value", "")], [element("em", [], [text("None")])]),
      ),
      {
        kind: "each",
        items: ref("options"),
        item: "option",
        key: member(ref("option"), "value"),
        // MenuItem values are text; the hook maps the text back to the
        // option's own value, so a numeric enum is not submitted as a string.
        body: element(
          "MenuItem",
          [exprProp("value", call(ref("String"), [member(ref("option"), "value")]))],
          [exprNode(member(ref("option"), "label"))],
        ),
      },
    ],
  ),
});

const booleanControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.boolean,
  props: controlProps.boolean(state),
  setup: bind(state.hooks.boolean.name),
  // A Switch has no helper slot of its own, so FormControl + FormHelperText
  // supplies the same error/description line the text fields get.
  root: element(
    "FormControl",
    [exprProp("error", isDefined(member(field, "error")))],
    [
      element("FormControlLabel", [
        exprProp("label", ref("label")),
        slotProp(
          "control",
          element("Switch", [
            exprProp("name", member(field, "name")),
            exprProp("checked", member(field, "value")),
            eventProp(
              "change",
              arrow(
                ["event"],
                call(member(field, "setValue"), [
                  member(member(ref("event"), "target"), "checked"),
                ]),
              ),
            ),
            eventProp("blur", member(field, "onBlur")),
          ]),
        ),
      ]),
      when(isDefined(helper), element("FormHelperText", [], [exprNode(helper)])),
    ],
  ),
});

const CONTROLS: Readonly<Record<ControlKind, (state: StateBinding) => ComponentIR>> = {
  text: textControl,
  number: numberControl,
  boolean: booleanControl,
  choice: choiceControl,
  date: dateControl,
};

/**
 * What a MUI pick adds to the picks' shared code: the paper its list is drawn
 * in, which ends with the line that says the list shows only some records,
 * and the style that keeps the pick's live region off the screen.
 *
 * The line reaches the paper through a context and not through MUI: the
 * paper slot is handed MUI's own props, and a prop of ours on it is one
 * neither major's types take. `TextField` is named among what this uses
 * because the pick draws one from text (`renderInput`), which the printer
 * does not read for names.
 */
const PICK_PAPER: ModuleText = {
  code: `/**
 * The line a pick's list ends with while it shows only some of the records
 * that match, handed down to its paper (\`PickPaper\`).
 */
const PickMore = createContext<string | undefined>(undefined);

/**
 * A pick's list, in MUI's paper, and under it the line \`PickMore\` holds. A
 * line and not an option, since it is nothing to pick; hidden from a screen
 * reader, which hears it from the pick's live region as it changes.
 */
const PickPaper = ({ children, ...paper }: PaperProps) => {
  const more = useContext(PickMore);

  return (
    <Paper {...paper}>
      {children}
      {more === undefined ? null : (
        <Typography aria-hidden="true" variant="body2" sx={{ px: 2, py: 1, color: "text.secondary" }}>
          {more}
        </Typography>
      )}
    </Paper>
  );
};

/** On the page for a screen reader, and nowhere on the screen: a pick's live region. */
const PICK_UNSEEN = {
  position: "absolute",
  width: "1px",
  height: "1px",
  margin: "-1px",
  padding: 0,
  border: 0,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
} as const;`,
  uses: ["createContext", "useContext", "Paper", "PaperProps", "Typography", "TextField"],
};

/**
 * A field that points at another record, picked with MUI's `Autocomplete`:
 * a box that is typed in, over a list that narrows as it is. What it holds is
 * the key as text, through the hook its kind of key is typed with, so a whole
 * number goes back as a number; which records the list holds, and what the
 * box shows, is the shared hook's (`usePick`), and so it is the same as under
 * any kit.
 *
 * `Autocomplete` is the combobox pattern already: its box has the role, the
 * list and its options theirs, and its keyboard is the pattern's. It is told
 * not to narrow the options itself (`filterOptions` hands back the hook's):
 * where the server narrowed them that would narrow them twice, and where the
 * browser does, by its own rule, which folds accents the server does not.
 * `options` is told of what is held as well, so that MUI knows the value it
 * is handed even when no option listed shows it.
 *
 * The live region beside it says what the hook says of the list. MUI 9 has
 * one of its own in the list, which says "Searching..." and "No ... found."
 * as they show, so under 9 this one says only the line MUI has no place for;
 * MUI 7 has none, so under 7 this one says all three.
 */
const drawnPick = (
  major: MuiMajor,
  // The box, as JSX of `params`, and what else the combobox is told: the two things
  // that differ between a form's field and a control over a list.
  box: string,
  told: readonly PropBinding[],
): ElementNode =>
  element(
    "PickMore.Provider",
    [exprProp("value", member(pick, "more"))],
    [
      element("Autocomplete", [
        exprProp("options", member(pick, "known")),
        exprProp("value", member(pick, "chosen")),
        exprProp("inputValue", member(pick, "text")),
        exprProp("open", member(pick, "open")),
        eventProp("open", member(pick, "show")),
        eventProp("close", member(pick, "leave")),
        // Only typing is typing: MUI also says the box changed when it puts
        // the label of what is held back in it, which the hook does itself.
        eventProp(
          "inputChange",
          raw('(_event, text, reason) => (reason === "input" ? pick.type(text) : undefined)'),
        ),
        eventProp("change", raw("(_event, option) => pick.choose(option)")),
        exprProp("filterOptions", raw("() => [...pick.offered]")),
        exprProp("getOptionLabel", raw("(option) => option.label")),
        exprProp("getOptionKey", raw("(option) => option.value")),
        exprProp("isOptionEqualToValue", raw("(option, value) => option.value === value.value")),
        exprProp("loading", member(pick, "asking")),
        staticProp("loadingText", PICK_SAYS.asking),
        exprProp("noOptionsText", member(pick, "none")),
        ...told,
        exprProp("slots", object({ paper: ref("PickPaper") })),
        // What it says is wrong is the pick's own words (`PICK_SAID`), and
        // not the field's error as typing would be told it. No `name`: the
        // box holds what a record is called, and the key is held elsewhere,
        // so a box named for the field would be read as holding its value.
        exprProp("renderInput", raw(`(params) => (${box})`)),
      ]),
      element(
        "Box",
        [
          staticProp("component", "span"),
          staticProp("role", "status"),
          staticProp("aria-live", "polite"),
          exprProp("sx", ref("PICK_UNSEEN")),
        ],
        [exprNode(member(pick, major === 9 ? "more" : "status"))],
      ),
    ],
  );

const pickControl =
  (kind: PickKind, major: MuiMajor) =>
  (state: StateBinding): ComponentIR => ({
    name: pickNames[kind],
    props: pickProps(kind, state),
    setup: pickSetup(kind, state),
    root: drawnPick(
      major,
      `
              <TextField
                {...params}
                label={label}
                required={required}
                error={field.error !== undefined}
                helperText={${PICK_SAID} ?? description}
              />
            `,
      [
        exprProp("disableClearable", binary("===", ref("clearable"), lit(false))),
        eventProp("blur", member(field, "onBlur")),
      ],
    ),
  });

/**
 * The same combobox over a list, as small as the controls beside it. It can always be
 * emptied, which is how the list stops being narrowed by it, and it has a width of its
 * own: `Autocomplete` is as wide as what holds it, which in a row is nothing. Wider than
 * the box for a short value, since what it shows is what a record is called.
 */
const listPick =
  (major: MuiMajor): UiAdapter["listPick"] =>
  (name) => ({
    name,
    doc: "A control over the list that picks another record by what it is called, and holds its key.",
    props: listPickProps,
    setup: listPickSetup,
    root: drawnPick(
      major,
      `
              <TextField
                {...params}
                label={label}
                error={held.error !== undefined}
                helperText={held.error}
              />
            `,
      [staticProp("size", "small"), exprProp("sx", object({ width: lit("16rem") }))],
    ),
  });

const PICKS: Readonly<Record<PickKind, (major: MuiMajor) => (state: StateBinding) => ComponentIR>> =
  {
    text: (major) => pickControl("text", major),
    number: (major) => pickControl("number", major),
  };

/**
 * A record another one points at. A link where it has a page of its own, as
 * the way back from a record's page is drawn, and otherwise its words alone.
 */
const pointed: UiAdapter["pointed"] = ({ label, link }) =>
  when(
    isDefined(link),
    element(
      "Link",
      [
        exprProp("href", member(link, "href")),
        eventProp("click", member(link, "onClick")),
        staticProp("underline", "hover"),
      ],
      [exprNode(label)],
    ),
    exprNode(label),
  );

// ---- Chrome ----------------------------------------------------------------

/**
 * The palette's quieter text, on a `Typography`. By `sx` and never by its
 * `color` prop: that one takes a palette path in MUI 7 and not in MUI 9, which
 * knows `textSecondary` and passes `text.secondary` over with nothing said, by
 * the compiler either. The text was then drawn as dark as what it stands beside.
 */
const QUIET: PropBinding = exprProp("sx", object({ color: lit("text.secondary") }));

const heading = (node: FieldNode): readonly ElementNode[] => [
  element(
    "Typography",
    [staticProp("variant", "subtitle1"), staticProp("component", "h3")],
    [text(node.label)],
  ),
  ...(node.description === undefined
    ? []
    : [element("Typography", [staticProp("variant", "body2"), QUIET], [text(node.description)])]),
];

const stack = (children: readonly ElementNode[], props: readonly PropBinding[] = []): ElementNode =>
  element("Stack", [staticProp("spacing", 2), ...props], children);

const section: UiAdapter["section"] = ({ field: node, children }) =>
  stack([...heading(node), ...children]);

/**
 * How many columns a section has at each width of the screen: one on a
 * phone, two from MUI's `sm`, and the third only from `md`, where there is
 * room for three controls somebody can type in. `minmax(0, 1fr)` and not
 * `1fr`: a column is then a share of the row whatever is in it, and one long
 * value cannot push its neighbours off the form.
 */
const SECTION_COLUMNS: Readonly<Record<2 | 3, Expr>> = {
  2: object({ xs: lit("minmax(0, 1fr)"), sm: lit("repeat(2, minmax(0, 1fr))") }),
  3: object({
    xs: lit("minmax(0, 1fr)"),
    sm: lit("repeat(2, minmax(0, 1fr))"),
    md: lit("repeat(3, minmax(0, 1fr))"),
  }),
};

/** From the first column to the last, however many there are at this width. */
const WHOLE_ROW = exprProp("sx", object({ gridColumn: lit("1 / -1") }));

/**
 * One section of a form that was given a layout. A CSS grid in `sx`, which
 * both majors take alike, and not MUI's `Grid`: that component's props
 * changed between majors, and all that is wanted of it here is columns that
 * become fewer on a narrow screen.
 *
 * The title is a heading a size up from a group's own (`heading`), since a
 * section may hold groups. Cells start at the top of their row, so that a
 * line of help under one control does not stretch the one beside it.
 */
const formSection: UiAdapter["formSection"] = ({ title, columns, cells }) => {
  const titled =
    title === undefined
      ? []
      : [
          element(
            "Typography",
            [staticProp("variant", "h6"), staticProp("component", "h3")],
            [text(title)],
          ),
        ];
  const fields =
    columns === 1
      ? cells.map((cell) => cell.node)
      : [
          element(
            "Box",
            [
              exprProp(
                "sx",
                object({
                  display: lit("grid"),
                  gap: lit(2),
                  alignItems: lit("start"),
                  gridTemplateColumns: SECTION_COLUMNS[columns],
                }),
              ),
            ],
            cells.map((cell) => (cell.wide ? element("Box", [WHOLE_ROW], [cell.node]) : cell.node)),
          ),
        ];
  const [only] = fields;

  // The grid alone where nothing stands over it: a Stack round one child
  // would be an element that does nothing.
  return titled.length === 0 && fields.length === 1 && only !== undefined
    ? only
    : stack([...titled, ...fields]);
};

const list: UiAdapter["list"] = ({ field: node, rowLabel, handle, index, row }) =>
  stack([
    ...heading(node),
    {
      kind: "each",
      items: member(handle, "ids"),
      item: "id",
      index,
      key: ref("id"),
      body: element(
        "Stack",
        [
          staticProp("direction", "row"),
          staticProp("spacing", 2),
          exprProp("sx", object({ alignItems: lit("flex-start") })),
        ],
        [
          stack(row, [exprProp("sx", object({ flexGrow: lit(1) }))]),
          element(
            "Button",
            [
              staticProp("type", "button"),
              staticProp("color", "error"),
              eventProp("click", arrow([], call(member(handle, "remove"), [ref(index)]))),
            ],
            [text("Remove")],
          ),
        ],
      ),
    },
    when(
      isDefined(member(handle, "error")),
      element("FormHelperText", [staticProp("error")], [exprNode(member(handle, "error"))]),
    ),
    element(
      "Box",
      [],
      [
        element(
          "Button",
          [
            staticProp("type", "button"),
            staticProp("variant", "outlined"),
            eventProp("click", member(handle, "append")),
          ],
          [text(`Add ${rowLabel.toLowerCase()}`)],
        ),
      ],
    ),
  ]);

const variants: UiAdapter["variants"] = ({ field: node, handle, branches }) => {
  const error = member(handle, "error");
  const required = mustBeFilled(node);

  return stack([
    // The same select a choice field gets, bound straight to the variant
    // handle. Its options are fixed by the schema, so they are written out
    // rather than mapped from a prop.
    element(
      "TextField",
      [
        staticProp("select"),
        staticProp("fullWidth"),
        exprProp("name", member(handle, "name")),
        staticProp("label", node.label),
        ...(required ? [staticProp("required")] : []),
        exprProp("value", member(handle, "value")),
        exprProp("error", isDefined(error)),
        exprProp(
          "helperText",
          node.description === undefined ? error : binary("??", error, lit(node.description)),
        ),
        eventProp(
          "change",
          arrow(
            ["event"],
            call(member(handle, "setValue"), [member(member(ref("event"), "target"), "value")]),
          ),
        ),
        eventProp("blur", member(handle, "onBlur")),
      ],
      [
        // A union the schema lets stay unset needs a way back to unset.
        ...(required
          ? []
          : [element("MenuItem", [staticProp("value", "")], [element("em", [], [text("None")])])]),
        ...branches.map((branch) =>
          element("MenuItem", [staticProp("value", String(branch.tag))], [text(branch.label)]),
        ),
      ],
    ),
    // A branch that is only its tag has nothing more to show.
    ...branches
      .filter((branch) => branch.children.length > 0)
      .map((branch) =>
        when(
          binary("===", member(handle, "value"), lit(String(branch.tag))),
          stack(branch.children),
        ),
      ),
  ]);
};

const form: UiAdapter["form"] = ({ handle, onSubmit, submitLabel, onCancel, children }) =>
  element(
    "Box",
    [
      staticProp("component", "form"),
      // The schema validates; the browser's own bubbles would only race it.
      staticProp("noValidate"),
      eventProp("submit", call(member(handle, "handleSubmit"), [onSubmit])),
    ],
    [
      stack([
        ...children,
        when(
          isDefined(member(handle, "error")),
          element("Alert", [staticProp("severity", "error")], [exprNode(member(handle, "error"))]),
        ),
        // A row and not the column the fields are in, so each button keeps its
        // own width.
        element(
          "Stack",
          [staticProp("direction", "row"), staticProp("spacing", 2)],
          [
            element(
              "Button",
              [
                staticProp("type", "submit"),
                staticProp("variant", "contained"),
                exprProp("disabled", member(handle, "submitting")),
              ],
              [exprNode(submitLabel)],
            ),
            // Not disabled while a submit is on its way: walking away from a
            // slow save is allowed, and the save is not undone by it.
            when(
              isDefined(onCancel),
              element(
                "Button",
                [staticProp("type", "button"), eventProp("click", onCancel)],
                [text("Cancel")],
              ),
            ),
          ],
        ),
      ]),
    ],
  );

/**
 * How wide the dialog a form is opened in may be, by the most columns the
 * form has: MUI's `sm` for one, as it was before a form had columns, and its
 * next two sizes for two and three.
 */
const EDITOR_WIDTH: Readonly<Record<1 | 2 | 3, string>> = { 1: "sm", 2: "md", 3: "lg" };

/** The cell a button is drawn in for each action a caller was handed, or nothing. */
const actionCells = (
  actions: TableSite["actions"],
  draw: (present: Expr) => ElementNode,
): readonly ElementNode[] =>
  actions.length === 0
    ? []
    : [
        draw(
          actions
            .map((action) => isDefined(action.handler))
            .reduce((any, present) => binary("||", any, present)),
        ),
      ];

/**
 * Kept on one line: a heading, and a row's buttons (`HELD_AT_THE_END`). A table squeezed for room
 * breaks whatever it can, and what it broke first was "Due On" over two lines
 * and a row's two buttons one above the other, which doubles every row's
 * height. The container scrolls sideways instead. Not the cells of a record:
 * a long note should wrap.
 */
const ON_ONE_LINE = exprProp("sx", object({ whiteSpace: lit("nowrap") }));

/**
 * A paragraph's cell, kept from being the column that gives way. MUI's cell
 * wraps as it is, so a table too wide for a phone took the room from the one
 * column that could be folded: a message came out two words a line, twelve
 * lines to a row. As wide as the other kit holds it (`min-w-48`).
 */
const PROSE = exprProp("sx", object({ minWidth: lit(192) }));

/**
 * The column of a row's buttons: held at the end of what can be seen while
 * the other columns scroll under it. Seen on a phone: it was
 * the column past the edge, "View" was cut to "VIE", and nothing said there
 * was more to the side. Where the table fits, a held column is where it was.
 *
 * It needs a surface of its own, or what scrolls under it shows through. That
 * is the page's, which is what MUI gives a heading it holds (`stickyHeader`).
 * A table set down on another colour gives these cells that colour.
 *
 * The buttons are on one line, but for a phone (below MUI's `sm`), where a
 * table short of room puts them under one another. Three on a line took two
 * thirds of a phone's width, and being held, took it from every other column.
 */
const HELD_AT_THE_END = exprProp(
  "sx",
  object({
    whiteSpace: object({ xs: lit("normal"), sm: lit("nowrap") }),
    position: lit("sticky"),
    // A pixel past the edge, which the container cuts off. A column is seldom
    // a whole number of pixels wide, and where it was rounded down, what is
    // under it showed in the last one.
    right: lit("-1px"),
    bgcolor: lit("background.default"),
  }),
);

/** How a heading sits in its cell: a number's at the end, where its values are, and on one line. */
const headingProps = (column: TableColumn): readonly PropBinding[] => [
  ...(column.numeric ? [staticProp("align", "right")] : []),
  ON_ONE_LINE,
];

/** A column's heading as its words and nothing else. */
const plainHeading = (column: TableColumn): ElementNode =>
  element("TableCell", headingProps(column), [text(column.header)]);

/**
 * A column's heading. Where the list can be put in order of the column and
 * the table was handed something to sort with, it is MUI's own sorting
 * heading: a `TableSortLabel`, which is a button the keyboard reaches and
 * presses, with an arrow MUI draws and hides from a screen reader itself.
 *
 * `sortDirection` is how MUI is told which way a column is sorted, and is
 * what a theme's overrides read. It says nothing for a column that is not
 * the sort (`false` writes no attribute at all), so `aria-sort` is given
 * beside it and says "none" there: a heading that sorts says so even while
 * it is not the one the rows are in order of. MUI lets a cell's own attribute
 * stand over the one it writes, in both majors, so this is what reaches the
 * cell in all three states.
 *
 * The label's own `direction` is which way its arrow points, and is asked
 * of an idle heading too, whose arrow shows under the pointer: up, since
 * from the smallest is what a press of it would ask for.
 */
const columnHeading = (column: TableColumn): ElementNode =>
  column.sort === undefined
    ? plainHeading(column)
    : when(
        column.sort.offered,
        element(
          "TableCell",
          [
            ...headingProps(column),
            // `false` where the column is not the sort, which is MUI's own
            // word for that and what `&&` leaves.
            exprProp(
              "sortDirection",
              binary(
                "&&",
                column.sort.active,
                cond(column.sort.descending, lit("desc"), lit("asc")),
              ),
            ),
            exprProp("aria-sort", column.sort.direction),
          ],
          [
            element(
              "TableSortLabel",
              [
                exprProp("active", column.sort.active),
                exprProp(
                  "direction",
                  cond(
                    binary("&&", column.sort.active, column.sort.descending),
                    lit("desc"),
                    lit("asc"),
                  ),
                ),
                eventProp("click", column.sort.press),
              ],
              [text(column.header)],
            ),
          ],
        ),
        plainHeading(column),
      );

/** One of a column's elements, drawn where the column is: always, but for one that may be left out. */
const ofColumn = (column: TableColumn, drawn: ElementNode): ElementNode =>
  column.shown === undefined ? drawn : when(column.shown, drawn);

const table: UiAdapter["table"] = ({
  label,
  columns,
  rows,
  row,
  key,
  actions,
  withheld,
  empty,
  span,
}) =>
  element(
    "TableContainer",
    [],
    [
      element(
        "Table",
        [staticProp("size", "small"), staticProp("aria-label", label)],
        [
          element(
            "TableHead",
            [],
            [
              element(
                "TableRow",
                [],
                [
                  ...columns.map((column) => ofColumn(column, columnHeading(column))),
                  ...actionCells(actions, (present) =>
                    when(
                      present,
                      element(
                        "TableCell",
                        [staticProp("align", "right"), HELD_AT_THE_END],
                        [text("Actions")],
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
          element(
            "TableBody",
            [],
            [
              // In the table and not in place of it: the headings still say
              // what would be here, and a screen reader still finds a table.
              when(
                binary("===", member(rows, "length"), lit(0)),
                element(
                  "TableRow",
                  [],
                  [
                    element(
                      "TableCell",
                      [
                        span === undefined
                          ? staticProp("colSpan", columns.length + (actions.length === 0 ? 0 : 1))
                          : exprProp("colSpan", span),
                      ],
                      [exprNode(empty)],
                    ),
                  ],
                ),
              ),
              {
                kind: "each",
                items: rows,
                item: row,
                key,
                body: element(
                  "TableRow",
                  [],
                  [
                    ...columns.map((column) =>
                      ofColumn(
                        column,
                        element(
                          "TableCell",
                          column.numeric
                            ? [staticProp("align", "right")]
                            : column.prose === true
                              ? [PROSE]
                              : [],
                          [column.content ?? exprNode(column.cell)],
                        ),
                      ),
                    ),
                    ...actionCells(actions, (present) =>
                      when(
                        present,
                        element(
                          "TableCell",
                          [staticProp("align", "right"), HELD_AT_THE_END],
                          actions.map((action) =>
                            when(
                              action.offered === undefined
                                ? isDefined(action.handler)
                                : binary("&&", isDefined(action.handler), action.offered),
                              element(
                                "Button",
                                [
                                  staticProp("size", "small"),
                                  // Which row a button is for is in its name,
                                  // for whoever cannot see which row it is in.
                                  exprProp("aria-label", {
                                    kind: "template",
                                    parts: [`${action.label} `, key],
                                  }),
                                  eventProp("click", arrow([], call(action.handler, [ref(row)]))),
                                  // Disabled, and not left out, while the rows are not
                                  // yet the routes' answer: the row keeps its shape,
                                  // and nothing is opened on a record that may be
                                  // about to be refused.
                                  ...(withheld === undefined
                                    ? []
                                    : [exprProp("disabled", withheld)]),
                                ],
                                [text(action.label)],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              },
            ],
          ),
        ],
      ),
    ],
  );

// ---- One record ---------------------------------------------------------------

/** Said where something is not there: quieter than a value, so it is not taken for one. */
const quiet = (words: string): ElementNode =>
  element("Typography", [staticProp("variant", "body2"), QUIET], [text(words)]);

/**
 * A group's name, or a list's. A level under the dialog's title where it is
 * the record's own, and one further in for a group inside a list. Fixed, and
 * not a prop: the place this is drawn by what is generated is a dialog, whose
 * title is the level above.
 */
const partHeading = (words: string, depth: number): ElementNode =>
  element(
    "Typography",
    [
      staticProp("variant", depth === 0 ? "subtitle1" : "subtitle2"),
      staticProp("component", depth === 0 ? "h3" : "h4"),
    ],
    [text(words)],
  );

const under = (children: readonly ElementNode[]): ElementNode =>
  element("Stack", [staticProp("spacing", 1)], children);

/**
 * Names in one column and values in the next, as a description list: that is
 * what it is, and a screen reader then says which value goes with which name.
 * The names' column is as wide as the longest of them and the values have the
 * rest.
 *
 * How a name and a value look is said here, once for the list, and not on
 * each of them: a record of twenty fields is then twenty names and twenty
 * values to read, and not forty elements each carrying its own styling.
 *
 * A value keeps the line breaks it was written with, which is what notes are
 * made of, and breaks inside a word where it must: one long address with no
 * space in it would otherwise push the dialog wider than the window.
 */
const NAMES_AND_VALUES = exprProp(
  "sx",
  object({
    display: lit("grid"),
    gridTemplateColumns: lit("max-content minmax(0, 1fr)"),
    columnGap: lit(2),
    rowGap: lit(0.5),
    m: lit(0),
    typography: lit("body2"),
    "& dt": object({ color: lit("text.secondary") }),
    "& dd": object({ m: lit(0), whiteSpace: lit("pre-wrap"), overflowWrap: lit("anywhere") }),
  }),
);

const INSIDE_A_LIST = object({ m: lit(0), pl: lit(3) });

/** A term and its value as they are, or the two chosen together where they may be left out. */
const whereHeld = (
  present: Expr | undefined,
  nodes: readonly ElementNode[],
): readonly ElementNode[] => (present === undefined ? nodes : [when(present, fragment(nodes))]);

/** What an item of a list is made of, with what stands for one that holds nothing where it may. */
const itemParts = (
  site: DetailsSite,
  each: Readonly<{ parts: readonly DetailsPart[]; present?: Expr }>,
  depth: number,
): readonly ElementNode[] => {
  const parts = each.parts.map((inner) => drawPart(site, inner, depth));

  return each.present === undefined
    ? parts
    : [when(each.present, under(parts), quiet(site.absent))];
};

const drawPart = (site: DetailsSite, part: DetailsPart, depth: number): ElementNode => {
  // No `default`: a new kind of part has to be given a look here.
  switch (part.kind) {
    case "entries":
      return element(
        "Box",
        [staticProp("component", "dl"), NAMES_AND_VALUES],
        part.entries.flatMap((entry) =>
          whereHeld(entry.present, [
            element("dt", [], [text(entry.term)]),
            element("dd", [], [entry.content ?? exprNode(entry.value)]),
          ]),
        ),
      );
    case "group": {
      const parts = part.parts.map((inner) => drawPart(site, inner, depth + 1));

      return under([
        partHeading(part.heading, depth),
        // One thing to choose between where the group may not be there, and
        // nothing wrapped round its parts where it always is.
        ...(part.present === undefined
          ? parts
          : [when(part.present, under(parts), quiet(site.absent))]),
      ]);
    }
    case "list": {
      const items =
        part.each.kind === "value"
          ? element(
              "Box",
              [staticProp("component", "ul"), exprProp("sx", INSIDE_A_LIST)],
              [
                {
                  kind: "each",
                  items: part.items,
                  item: part.item,
                  index: part.index,
                  key: ref(part.index),
                  body: element(
                    "Typography",
                    [staticProp("component", "li"), staticProp("variant", "body2")],
                    [exprNode(part.each.value)],
                  ),
                },
              ],
            )
          : element(
              "Box",
              // Numbered: an item has no name of its own, and "the third
              // line" is how one is pointed at.
              [staticProp("component", "ol"), exprProp("sx", INSIDE_A_LIST)],
              [
                {
                  kind: "each",
                  items: part.items,
                  item: part.item,
                  index: part.index,
                  key: ref(part.index),
                  body: element(
                    "Box",
                    [staticProp("component", "li"), exprProp("sx", object({ mb: lit(1) }))],
                    itemParts(site, part.each, depth + 1),
                  ),
                },
              ],
            );

      return under([
        partHeading(part.heading, depth),
        part.filled === true
          ? items
          : when(binary("===", member(part.items, "length"), lit(0)), quiet(site.none), items),
      ]);
    }
    case "held":
      return when(part.present, drawPart(site, part.part, depth));
  }
};

const details: UiAdapter["details"] = (site) => {
  const parts = site.parts.map((part) => drawPart(site, part, 0));

  return stack([
    ...parts,
    ...(site.blank === undefined ? [] : [when(site.blank.when, quiet(site.blank.words))]),
  ]);
};

// ---- A page of records ----------------------------------------------------------

type ListFilters = NonNullable<ListPageSite["filters"]>;

/**
 * As tall as a small field. The buttons stand at the top of the row beside
 * the fields, so that a line of help under one field does not move them, and
 * at their own height they would then sit a few pixels above the fields'
 * middle.
 */
const BESIDE_A_FIELD = exprProp("sx", object({ height: lit(40) }));

const filterField = (field: ListFilters["fields"][number]): ElementNode =>
  field.pick === undefined
    ? filterBox(field)
    : when(
        isDefined(field.pick.from),
        field.pick.drawn,
        field.pick.typed ? filterBox(field) : undefined,
      );

const filterBox = (field: ListFilters["fields"][number]): ElementNode =>
  element(
    "TextField",
    [
      staticProp("size", "small"),
      staticProp("label", field.label),
      ...(field.control.kind === "choice" ? [staticProp("select")] : []),
      // Text, and not type="number": see the form's own number control. The
      // numeric keypad is still what a touch device brings up.
      ...(field.control.kind === "number"
        ? [exprProp("slotProps", object({ htmlInput: object({ inputMode: lit("numeric") }) }))]
        : []),
      exprProp("value", field.value),
      eventProp(
        "change",
        arrow(["event"], call(field.change, [member(member(ref("event"), "target"), "value")])),
      ),
      ...(field.error === undefined
        ? []
        : [exprProp("error", isDefined(field.error)), exprProp("helperText", field.error)]),
      // One width for every box, a select and a box of text alike. A select
      // with nothing picked is as wide as nothing, which cuts its own label
      // short, and a box of text left to itself is wider than this: four of
      // those and the buttons were a few pixels more than the page, and the
      // buttons went to a line of their own.
      exprProp("sx", object({ width: lit("12rem") })),
    ],
    field.control.kind === "choice"
      ? [
          element("MenuItem", [staticProp("value", "")], [element("em", [], [text("Any")])]),
          ...field.control.options.map((option) =>
            element("MenuItem", [staticProp("value", option.value)], [text(option.label)]),
          ),
        ]
      : [],
  );

/**
 * What makes a `TextField` the control for one end of each kind of range.
 *
 * A number is typed into a box of text, and not one of type="number", for the
 * reason the form's own number control gives. What differs between the two is
 * the keypad a touch device brings up: one with a decimal point for a number
 * that may have a fraction.
 *
 * A day is the browser's own date control, and nothing is depended on for it.
 * It is told the first day there is to ask about and the last, so that it
 * offers no year the routes do not read: left to itself a browser lets the
 * year run to six digits. That is advice to the browser, and the state still
 * checks what the control comes to hold.
 *
 * The label is kept shrunk, above the box, on every one of them. A date
 * control always shows something (its own "dd/mm/yyyy" while it is empty),
 * and a label resting inside the box would be drawn over that. And an end's
 * label is long for a box this narrow, the field's name and then which end:
 * resting inside, it is cut at the box's edge, and the word it loses is the
 * one that says which end this is. Shrunk, it has the width above the box,
 * and the two ends of a pair read alike whatever they take.
 *
 * No `default` arm: a new kind of control has to say here how MUI draws it.
 */
const rangeInput = (control: ListRangeControl): readonly PropBinding[] => {
  const slots = (htmlInput: Expr): PropBinding =>
    exprProp("slotProps", object({ inputLabel: object({ shrink: lit(true) }), htmlInput }));

  switch (control.kind) {
    case "whole":
      return [slots(object({ inputMode: lit("numeric") }))];
    case "decimal":
      return [slots(object({ inputMode: lit("decimal") }))];
    case "day":
      return [
        staticProp("type", "date"),
        slots(object({ min: lit(control.first), max: lit(control.last) })),
      ];
  }
};

/**
 * One end of a range. Named by its label, which says the field and which end
 * of it. What is wrong with what it holds is its helper text, which MUI ties
 * to the input (`aria-describedby`) and marks it invalid for.
 */
const rangeEnd = (control: ListRangeControl, end: ListRangeEndSite): ElementNode =>
  element("TextField", [
    staticProp("size", "small"),
    staticProp("label", end.label),
    ...rangeInput(control),
    exprProp("value", end.value),
    eventProp(
      "change",
      arrow(["event"], call(end.change, [member(member(ref("event"), "target"), "value")])),
    ),
    exprProp("error", isDefined(end.error)),
    exprProp("helperText", end.error),
    // Narrower than a field's own control, and both ends the same: the two
    // are read as a pair, and a pair as wide as two fields would take a row
    // of the page to itself.
    exprProp("sx", object({ width: lit("11rem") })),
  ]);

/**
 * The two ends of a range, side by side and closer together than the fields
 * are, as one group that is named for the field. Each end still carries the
 * field's name in its own label, for whoever reaches it without the group.
 *
 * The pair wraps, as the row it is in does. Side by side the two are wider
 * than a narrow phone, and a pair that could not put its second end under
 * its first would push the page sideways there. Under one another they are as
 * far apart as any other two boxes there: closer, the second's label, which
 * stands on its top edge, was against the box above.
 */
const rangeGroup = (range: ListRangeSite): ElementNode =>
  element(
    "Stack",
    [
      staticProp("role", "group"),
      staticProp("aria-label", range.label),
      staticProp("direction", "row"),
      staticProp("spacing", 1),
      // A gap, and not margins on the children, which a pair that wrapped
      // would have none of between its rows.
      staticProp("useFlexGap"),
      // From the top, as the row they are in is: a line of help under one end
      // does not move the other.
      exprProp(
        "sx",
        object({ alignItems: lit("flex-start"), flexWrap: lit("wrap"), rowGap: lit(2) }),
      ),
    ],
    [rangeEnd(range.control, range.from), rangeEnd(range.control, range.to)],
  );

/**
 * What makes a `Stack` a row of controls: wrapped onto a second row where
 * they do not fit, with the same gap between rows as between fields, and
 * from the top, so that a line of help under one does not move the others.
 */
const FILTER_ROW: readonly PropBinding[] = [
  staticProp("direction", "row"),
  staticProp("spacing", 2),
  staticProp("useFlexGap"),
  exprProp("sx", object({ alignItems: lit("flex-start"), flexWrap: lit("wrap") })),
];

/** What makes a `Stack` the form the controls are in, laid out as `laid` says: see `filterBar`. */
const filterForm = (filters: ListFilters, laid: readonly PropBinding[]): readonly PropBinding[] => [
  staticProp("component", "form"),
  staticProp("role", "search"),
  staticProp("aria-label", "Narrow the list"),
  ...laid,
  eventProp("submit", filters.apply),
];

/** Controls as they stand in a row: the fields, then the ranges. */
const filterControls = (
  fields: ListFilters["fields"],
  ranges: ListFilters["ranges"],
): readonly ElementNode[] => [
  ...fields.map((field) =>
    field.shown === undefined ? filterField(field) : when(field.shown, filterField(field)),
  ),
  ...ranges.map(rangeGroup),
];

/**
 * The buttons, as one thing in the row: where the row wraps they go down
 * together. Each by itself, Clear was left alone on a line under Apply.
 *
 * The last of them, where some controls are folded away, draws those and
 * folds them away again. It says which it will do, and whether what it opens
 * is open (`aria-expanded`). It is last so that nothing is moved by its words
 * changing, and so that what it opens, which follows the row, is where the
 * keyboard goes from it.
 */
const filterButtons = (filters: ListFilters): ElementNode =>
  element(
    "Stack",
    // Closer to each other than the fields are: two of them are drawn as
    // text, with room of their own round the words.
    [staticProp("direction", "row"), staticProp("spacing", 1)],
    [
      element(
        "Button",
        [staticProp("type", "submit"), staticProp("variant", "outlined"), BESIDE_A_FIELD],
        [text("Apply")],
      ),
      element(
        "Button",
        [
          staticProp("type", "button"),
          exprProp("disabled", binary("===", filters.clear, undefinedExpr)),
          eventProp("click", filters.clear),
          BESIDE_A_FIELD,
        ],
        [text("Clear")],
      ),
      ...(filters.more === undefined
        ? []
        : [
            element(
              "Button",
              [
                staticProp("type", "button"),
                exprProp("aria-expanded", filters.more.open),
                eventProp("click", filters.more.toggle),
                BESIDE_A_FIELD,
              ],
              [exprNode(filters.more.label)],
            ),
          ]),
    ],
  );

/**
 * The controls over the list, as a form of their own: Enter in any of them
 * asks, and so does the button. Named as a search, which is the landmark a
 * screen reader's user goes to for this.
 *
 * Where some are folded away the form is the row and, under it while they
 * are drawn, a second row of those: in the same form, so that Enter in one
 * of them asks as well. That row is a group with a name, for whoever comes
 * to one of its controls and is told what they are among.
 */
const filterBar = (filters: ListFilters): ElementNode => {
  const row = [...filterControls(filters.fields, filters.ranges), filterButtons(filters)];

  return filters.more === undefined
    ? element("Stack", filterForm(filters, FILTER_ROW), row)
    : element("Stack", filterForm(filters, [staticProp("spacing", 2)]), [
        element("Stack", FILTER_ROW, row),
        when(
          filters.more.open,
          element(
            "Stack",
            [staticProp("role", "group"), staticProp("aria-label", "More filters"), ...FILTER_ROW],
            filterControls(filters.more.fields, filters.more.ranges),
          ),
        ),
      ]);
};

/** Children side by side, as the pager's parts are. */
const across = (justifyContent: string, children: readonly ElementNode[]): ElementNode =>
  element(
    "Stack",
    [
      staticProp("direction", "row"),
      staticProp("spacing", 2),
      exprProp("sx", object({ alignItems: lit("center"), justifyContent: lit(justifyContent) })),
    ],
    children,
  );

/**
 * Children side by side where there is room, and under one another where
 * there is not: a page's heading and its buttons, and the buttons themselves.
 *
 * Seen in a browser 390 pixels wide: a heading with Export, Import and New
 * beside it is wider than a phone, and a row that cannot wrap pushed the last
 * button off the page and the page sideways with it. The gap is the row's own
 * (`useFlexGap`) so that it is the gap between the rows of one that wrapped
 * too, which margins on the children would not be. Where everything fits on
 * one row, as at a desk, this is drawn as `across` draws it.
 */
const acrossOrUnder = (justifyContent: string, children: readonly ElementNode[]): ElementNode =>
  element(
    "Stack",
    [
      staticProp("direction", "row"),
      staticProp("spacing", 2),
      staticProp("useFlexGap"),
      exprProp(
        "sx",
        object({
          alignItems: lit("center"),
          justifyContent: lit(justifyContent),
          flexWrap: lit("wrap"),
        }),
      ),
    ],
    children,
  );

/** Drawn whether or not there is such a page, and disabled where there is not. */
const pageButton = (label: string, handler: Expr): ElementNode =>
  element(
    "Button",
    [exprProp("disabled", binary("===", handler, undefinedExpr)), eventProp("click", handler)],
    [text(label)],
  );

/** What went wrong, and the one thing to do about it. Nothing where nothing has. */
const problemBanner = (problem: Expr, reload: Expr): ElementNode =>
  when(
    isDefined(problem),
    element(
      "Alert",
      [
        staticProp("severity", "error"),
        slotProp(
          "action",
          element(
            "Button",
            [
              staticProp("color", "inherit"),
              staticProp("size", "small"),
              eventProp("click", reload),
            ],
            [text("Load again")],
          ),
        ),
      ],
      [exprNode(problem)],
    ),
  );

/** What a list page is told of its Import button, where it has one. */
type ImportSite = NonNullable<ListPageSite["import"]>;

/**
 * The Import button, drawn as Export is, and the browser's own file picker it
 * opens, which is never drawn: a file input is drawn by each browser its own
 * way, and MUI has no picker of its own. The button is a button, so it is
 * reached and pressed by keyboard as any other is. Neither is drawn for
 * someone who may not create. While a file is on its way the button is
 * disabled and says so.
 */
const importButton = (site: ImportSite): readonly ElementNode[] => [
  when(
    isDefined(site.handler),
    element(
      "Button",
      [
        staticProp("variant", "outlined"),
        exprProp("disabled", site.sending),
        eventProp("click", site.handler),
      ],
      [exprNode(cond(site.sending, lit(site.busyLabel), lit(site.label)))],
    ),
  ),
  when(
    isDefined(site.handler),
    element(
      "input",
      [
        exprProp("ref", site.picker),
        staticProp("type", "file"),
        staticProp("accept", site.accept),
        staticProp("hidden"),
        // Never reached by anyone, since it is never drawn: named all the same,
        // for whatever finds a page's inputs by what they are.
        staticProp("aria-label", `${site.label} a file`),
        eventProp("change", site.picked),
      ],
      [],
    ),
  ),
];

/**
 * What came of the last file, over the list where the problem banner is, and
 * as it is drawn: an alert that a screen reader reads out as it appears, or a
 * notice that is a status and not an error where records were stored. Each
 * issue is an item of a list inside it, so that it is read with the rest. It
 * stays until it is closed, or another file is picked.
 */
const importOutcome = (site: ImportSite): ElementNode => {
  const stored = member(site.outcome, "stored");
  const issues = member(site.outcome, "issues");

  return when(
    isDefined(site.outcome),
    element(
      "Alert",
      [
        exprProp("severity", cond(stored, lit("success"), lit("error"))),
        exprProp("role", cond(stored, lit("status"), lit("alert"))),
        eventProp("close", site.dismiss),
      ],
      [
        exprNode(member(site.outcome, "said")),
        when(
          binary("!==", member(issues, "length"), lit(0)),
          element(
            "Box",
            [staticProp("component", "ul"), exprProp("sx", object({ my: lit(0), pl: lit(2) }))],
            [
              {
                kind: "each",
                items: issues,
                item: "issue",
                index: "at",
                // The routes' own order, which does not change while it is
                // shown: an issue is where it is in the list.
                key: ref("at"),
                body: element("li", [], [exprNode(ref("issue"))]),
              },
            ],
          ),
        ),
      ],
    ),
  );
};

/**
 * What is new, over the table. A line that is always there and always as high
 * as its button, so that nothing under it moves when it has something to say.
 * Read out when a screen reader is idle, as a status is, and not called one:
 * the test a project was created with asks a page for its one status, which is
 * the pager's, and that test is the project's own.
 */
const newsLine = (site: NonNullable<ListPageSite["news"]>): ElementNode =>
  across("flex-end", [
    element(
      "Typography",
      [
        staticProp("variant", "body2"),
        staticProp("aria-live", "polite"),
        staticProp("aria-atomic", "true"),
      ],
      [exprNode(site.said)],
    ),
    element(
      "Button",
      [staticProp("size", "small"), eventProp("click", site.again)],
      [text(site.label)],
    ),
  ]);

const listPage: UiAdapter["listPage"] = ({
  title,
  held,
  id,
  problem,
  reload,
  news,
  create,
  export: exported,
  import: taken,
  filters,
  table: records,
  pager,
  details: viewer,
  editor,
  removal,
}) => {
  const creating =
    create === undefined
      ? []
      : [
          when(
            isDefined(create.handler),
            element(
              "Button",
              [staticProp("variant", "contained"), eventProp("click", create.handler)],
              [text(create.label)],
            ),
          ),
        ];
  // The files, in and out: quieter than the new record, as each changes
  // nothing on its own that a person has not picked.
  const files = [
    ...(exported === undefined
      ? []
      : [
          element(
            "Button",
            [staticProp("variant", "outlined"), eventProp("click", exported.handler)],
            [text(exported.label)],
          ),
        ]),
    ...(taken === undefined ? [] : importButton(taken)),
  ];

  return stack([
    acrossOrUnder("space-between", [
      element(
        "Typography",
        // Under another record's page, whose own heading is the `h1`: a level
        // further in, and smaller than it.
        held === undefined
          ? [staticProp("variant", "h5"), staticProp("component", "h1")]
          : [
              exprProp("variant", cond(held, lit("h6"), lit("h5"))),
              exprProp("component", cond(held, lit("h2"), lit("h1"))),
            ],
        [text(title)],
      ),
      // The files beside the new record, and quieter: they change nothing.
      // One group, so that the heading keeps the other side of the row to
      // itself. The group goes under the heading where the two do not fit
      // side by side, and its buttons under one another where they do not.
      // From the start, which only shows once its buttons have wrapped: a
      // group on one row is as wide as its buttons and has no room to place
      // them in, and one that wrapped then starts where the heading over it
      // does, as a group that went under the heading whole already did.
      ...(files.length === 0 ? creating : [acrossOrUnder("flex-start", [...files, ...creating])]),
    ]),
    ...(filters === undefined
      ? []
      : [
          filters.shown === undefined
            ? filterBar(filters)
            : when(filters.shown, filterBar(filters)),
        ]),
    problemBanner(problem, reload),
    ...(taken === undefined ? [] : [importOutcome(taken)]),
    ...(news === undefined ? [] : [newsLine(news)]),
    records,
    across("flex-end", [
      // A status, so that a screen reader is told where a new page starts
      // without the table being read to it again.
      element(
        "Typography",
        [staticProp("variant", "body2"), staticProp("role", "status")],
        [exprNode(pager.range)],
      ),
      pageButton("Previous", pager.previous),
      pageButton("Next", pager.next),
    ]),
    ...(viewer === undefined
      ? []
      : [
          element(
            "Dialog",
            [
              exprProp("open", viewer.open),
              eventProp("close", viewer.close),
              staticProp("fullWidth"),
              staticProp("maxWidth", "sm"),
              staticProp("aria-labelledby", `${id}-details-title`),
            ],
            [
              element(
                "DialogTitle",
                [staticProp("id", `${id}-details-title`)],
                [text(viewer.title)],
              ),
              element("DialogContent", [], [viewer.body]),
              element(
                "DialogActions",
                [],
                [
                  ...(viewer.edit === undefined
                    ? []
                    : [
                        when(
                          isDefined(viewer.edit),
                          element("Button", [eventProp("click", viewer.edit)], [text("Edit")]),
                        ),
                      ]),
                  element("Button", [eventProp("click", viewer.close)], [text("Close")]),
                ],
              ),
            ],
          ),
        ]),
    ...(editor === undefined
      ? []
      : [
          element(
            "Dialog",
            [
              exprProp("open", editor.open),
              eventProp("close", editor.close),
              staticProp("fullWidth"),
              staticProp("maxWidth", EDITOR_WIDTH[editor.columns ?? 1]),
              // A Dialog is not named by its title unless it is told to be.
              staticProp("aria-labelledby", `${id}-editor-title`),
            ],
            [
              element(
                "DialogTitle",
                [staticProp("id", `${id}-editor-title`)],
                [exprNode(editor.title)],
              ),
              element(
                "DialogContent",
                [],
                [
                  // Content that follows a title has no padding above it, and
                  // the first field's label is drawn over its top edge.
                  element("Box", [exprProp("sx", object({ pt: lit(1) }))], [editor.form]),
                ],
              ),
            ],
          ),
        ]),
    ...(removal === undefined
      ? []
      : [
          element(
            "Dialog",
            [
              exprProp("open", removal.open),
              eventProp("close", removal.cancel),
              staticProp("aria-labelledby", `${id}-removal-title`),
            ],
            [
              element(
                "DialogTitle",
                [staticProp("id", `${id}-removal-title`)],
                [text(removal.title)],
              ),
              element(
                "DialogContent",
                [],
                [element("DialogContentText", [], [text(removal.warning)])],
              ),
              element(
                "DialogActions",
                [],
                [
                  element("Button", [eventProp("click", removal.cancel)], [text("Cancel")]),
                  element(
                    "Button",
                    [
                      staticProp("color", "error"),
                      staticProp("variant", "contained"),
                      eventProp("click", removal.confirm),
                    ],
                    [text("Remove")],
                  ),
                ],
              ),
            ],
          ),
        ]),
  ]);
};

/** What a page for one record is told of the moves its record's state allows, where it has such a state. */
type MovesSite = NonNullable<DetailsPageSite["moves"]>;

/**
 * What came of the last move, and the moves there are now, under the record.
 *
 * Each sentence is an `Alert`, which is a `div` and takes a ref: the state
 * puts focus there when the button that was pressed has gone with the word it
 * moved the record from, so each can be focused and neither is a stop on the
 * way through the page (`tabIndex={-1}`). One that was made is a status,
 * said when whoever listens is next idle. One that was not is an alert. That
 * is the role an `Alert` has unless it is told another, and it is written
 * out so that the markup says which of the two each is.
 *
 * The buttons are a group named by the words over them. Each is a real
 * button, so it is reached and pressed by keyboard as any other is. While a
 * move is under way all of them are disabled and the one pressed says so, in
 * the kit's own way (`loading`) and to whatever reads the page (`aria-busy`).
 * No group is drawn where there is no move to make: a name with nothing
 * under it would be read out and lead nowhere.
 */
const movesOf = (site: MovesSite): readonly ElementNode[] => [
  when(
    isDefined(site.made),
    element(
      "Alert",
      [
        staticProp("severity", "success"),
        staticProp("role", "status"),
        staticProp("tabIndex", -1),
        exprProp("ref", site.said),
      ],
      [exprNode(site.made)],
    ),
  ),
  when(
    isDefined(site.refused),
    element(
      "Alert",
      [
        staticProp("severity", "error"),
        staticProp("role", "alert"),
        staticProp("tabIndex", -1),
        exprProp("ref", site.said),
      ],
      [exprNode(site.refused)],
    ),
  ),
  when(
    binary("!==", member(site.items, "length"), lit(0)),
    element(
      "Stack",
      [
        staticProp("role", "group"),
        staticProp("aria-labelledby", site.id),
        staticProp("direction", "row"),
        staticProp("spacing", 1),
        // Onto a second line where a phone has no room for them in one, with
        // the same gap between the lines as between the buttons.
        staticProp("useFlexGap"),
        exprProp("sx", object({ alignItems: lit("center"), flexWrap: lit("wrap") })),
      ],
      [
        element(
          "Typography",
          [staticProp("id", site.id), staticProp("variant", "body2"), QUIET],
          [text(site.label)],
        ),
        {
          kind: "each",
          items: site.items,
          item: "move",
          key: member(ref("move"), "word"),
          body: element(
            "Button",
            [
              staticProp("variant", "outlined"),
              exprProp("loading", binary("===", site.moving, member(ref("move"), "word"))),
              exprProp("disabled", site.busy),
              exprProp("aria-busy", binary("===", site.moving, member(ref("move"), "word"))),
              eventProp("click", member(ref("move"), "make")),
            ],
            [exprNode(member(ref("move"), "label"))],
          ),
        },
      ],
    ),
  ),
];

const detailsPage: UiAdapter["detailsPage"] = ({
  title,
  back,
  loading,
  problem,
  reload,
  body,
  moves,
  under: drawn,
}) =>
  stack([
    when(
      back.given,
      element(
        "Link",
        [
          exprProp("href", back.href),
          eventProp("click", back.follow),
          staticProp("underline", "hover"),
          staticProp("variant", "body2"),
          // A Stack stretches what is in it, and a link as wide as the page
          // is followed by a click nowhere near its words.
          exprProp("sx", object({ alignSelf: lit("flex-start") })),
        ],
        [text(back.label)],
      ),
    ),
    element(
      "Typography",
      [staticProp("variant", "h5"), staticProp("component", "h1")],
      [text(title)],
    ),
    problemBanner(problem, reload),
    when(
      loading.shown,
      // A status, so that a screen reader is told the page is not empty but waiting.
      element(
        "Typography",
        [staticProp("variant", "body2"), staticProp("role", "status"), QUIET],
        [text(loading.label)],
      ),
    ),
    body,
    ...(moves === undefined ? [] : movesOf(moves)),
    ...(drawn === undefined ? [] : [drawn]),
  ]);

/** The box a stream is in: as tall as it needs up to most of a window, and scrolled from there. */
const STREAM_BOX = exprProp(
  "sx",
  object({
    maxHeight: lit("60vh"),
    overflowY: lit("auto"),
    // The hook keeps the place of whoever is reading, and a browser that kept it as
    // well would move them twice.
    overflowAnchor: lit("none"),
    p: lit(2),
  }),
);

/** Text as it was written: its line breaks kept, and a word broken where it must be. */
const AS_WRITTEN = object({ whiteSpace: lit("pre-wrap"), overflowWrap: lit("anywhere") });

const stream: UiAdapter["stream"] = ({
  title,
  standing,
  problem,
  reload,
  earlier,
  loading,
  empty,
  log,
  records,
  record,
  key,
  mine,
  who,
  when: made,
  lead,
  body,
  form: maker,
}) =>
  stack([
    element(
      "Typography",
      [staticProp("variant", "h6"), staticProp("component", "h2")],
      [text(title)],
    ),
    when(
      isDefined(standing.said),
      element(
        "Alert",
        [
          staticProp("severity", "info"),
          staticProp("role", "status"),
          slotProp(
            "action",
            when(
              isDefined(standing.again),
              element(
                "Button",
                [
                  staticProp("color", "inherit"),
                  staticProp("size", "small"),
                  eventProp("click", standing.again),
                ],
                [text(standing.label)],
              ),
            ),
          ),
        ],
        [exprNode(standing.said)],
      ),
    ),
    problemBanner(problem, reload),
    when(
      isDefined(earlier.handler),
      element(
        "Button",
        [
          staticProp("size", "small"),
          eventProp("click", earlier.handler),
          exprProp("sx", object({ alignSelf: lit("center") })),
        ],
        [exprNode(earlier.label)],
      ),
    ),
    element(
      "Paper",
      [
        staticProp("variant", "outlined"),
        staticProp("role", "log"),
        staticProp("aria-label", title),
        exprProp("aria-busy", log.busy),
        // It scrolls, so the keyboard has to be able to come to it.
        staticProp("tabIndex", 0),
        exprProp("ref", log.box),
        eventProp("scroll", log.scrolled),
        STREAM_BOX,
      ],
      [
        when(loading.shown, quiet(loading.label)),
        when(empty.shown, quiet(empty.words)),
        element(
          "Stack",
          [
            staticProp("component", "ul"),
            staticProp("spacing", 1.5),
            exprProp("sx", object({ listStyle: lit("none"), m: lit(0), p: lit(0) })),
          ],
          [
            {
              kind: "each",
              items: records,
              item: record,
              key,
              body: element(
                "Stack",
                [
                  staticProp("component", "li"),
                  staticProp("spacing", 0.5),
                  exprProp(
                    "sx",
                    object({
                      alignItems:
                        mine === undefined
                          ? lit("flex-start")
                          : cond(mine, lit("flex-end"), lit("flex-start")),
                    }),
                  ),
                ],
                [
                  element(
                    "Typography",
                    [staticProp("variant", "caption"), QUIET],
                    [
                      ...(who === undefined ? [] : [exprNode(who), exprNode(lit(" \u00b7 "))]),
                      element("time", [exprProp("dateTime", made.stored)], [exprNode(made.shown)]),
                    ],
                  ),
                  ...(lead === undefined && body === undefined
                    ? []
                    : [
                        element(
                          "Paper",
                          [
                            staticProp("variant", "outlined"),
                            exprProp(
                              "sx",
                              object({
                                px: lit(1.5),
                                py: lit(1),
                                maxWidth: lit("85%"),
                                ...(mine === undefined
                                  ? {}
                                  : {
                                      borderColor: cond(mine, lit("primary.main"), lit("divider")),
                                    }),
                              }),
                            ),
                          ],
                          [
                            ...(lead === undefined
                              ? []
                              : [lead].map(({ text: words, present }) => {
                                  const drawn = element(
                                    "Typography",
                                    [staticProp("variant", "body2"), exprProp("sx", AS_WRITTEN)],
                                    [exprNode(words)],
                                  );

                                  return present === undefined ? drawn : when(present, drawn);
                                })),
                            ...(body === undefined ? [] : [body]),
                          ],
                        ),
                      ]),
                ],
              ),
            },
          ],
        ),
      ],
    ),
    ...(maker === undefined
      ? []
      : [
          when(
            maker.given,
            element(
              "Box",
              [
                staticProp("role", "group"),
                staticProp("aria-label", maker.label),
                exprProp("ref", maker.box),
              ],
              [maker.body],
            ),
          ),
        ]),
  ]);

/**
 * `major` is the seam for an API that differs between the majors, and the
 * output is verified per major. Almost everything emitted here (`slotProps`
 * on TextField, `Stack`, `sx`, `Autocomplete`) has the same surface in 7 and
 * 9. The one line that differs is what a pick's live region says, because 9's
 * `Autocomplete` has a live region of its own and 7's has none (see
 * `pickControl`).
 */
export const muiAdapter = (major: MuiMajor): UiAdapter => ({
  imports,
  controlNames,
  controls: (kinds, state) => kinds.map((kind) => CONTROLS[kind](state)),
  control: controlSite,
  pickNames,
  picks: (kinds, state) => kinds.map((kind) => PICKS[kind](major)(state)),
  pickShared: [PICK_SHARED, PICK_PAPER],
  pick: pickSite,
  listPick: listPick(major),
  pointed,
  section,
  formSection,
  list,
  // A TextField labels itself; the picker needs nothing declared for it.
  variantSetup: [],
  variants,
  form,
  unbound,
  table,
  details,
  listPage,
  stream,
  detailsPage,
});
