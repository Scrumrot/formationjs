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
  SetupBinding,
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
  raw,
  ref,
  staticProp,
  text,
  undefinedExpr,
  when,
} from "@formationjs/core";
import {
  PICK_IMPORTS,
  PICK_SAID,
  PICK_SHARED,
  bind,
  controlNames,
  controlProps,
  controlSite,
  field,
  LIST_HELD,
  listPickProps,
  listPickSetup,
  pick,
  pickNames,
  pickProps,
  pickSetup,
  pickSite,
  unbound,
} from "@formationjs/ui-kit";

export { SHADCN_THEME_EXPORT, UNUSED_THEME_TOKENS, emitShadcnTheme } from "./theme.js";

/**
 * The shadcn/ui adapter: controls and chrome built from shadcn's `Field`
 * family, the layout components it ships for forms that are not tied to any
 * one form library.
 *
 * Two things set this kit apart from MUI, and both show in the output.
 *
 * It is not a dependency. shadcn components are source files copied into the
 * app, so there is no package to import from: the specifier is the app's own
 * alias for the folder they were copied to (`aliases.ui` in components.json),
 * and each component comes from its own file.
 *
 * And nothing labels itself. A MUI `TextField` takes `label` and wires the
 * `<label>`, the helper text and the ARIA attributes on its own; here the
 * generated control does that wiring, with an id from `useId`.
 *
 * Verified against the Radix-based components (shadcn's default primitives).
 */

export type ShadcnOptions = Readonly<{
  /** Import specifier of the folder holding the app's shadcn components. */
  ui: string;
}>;

/** What `shadcn init` writes as `aliases.ui` unless the app says otherwise. */
export const DEFAULT_UI_ALIAS = "@/components/ui";

// Which file each tag lives in. The keys are also the names `shadcn add`
// takes, which is how the CLI can tell a user what a generated form needs.
const FILES: Readonly<Record<string, readonly string[]>> = {
  alert: ["Alert", "AlertDescription"],
  button: ["Button"],
  dialog: [
    "Dialog",
    "DialogContent",
    "DialogDescription",
    "DialogFooter",
    "DialogHeader",
    "DialogTitle",
  ],
  field: [
    "Field",
    "FieldContent",
    "FieldDescription",
    "FieldError",
    "FieldGroup",
    "FieldLabel",
    "FieldLegend",
    "FieldSet",
  ],
  input: ["Input"],
  select: ["Select", "SelectContent", "SelectItem", "SelectTrigger", "SelectValue"],
  switch: ["Switch"],
  table: ["Table", "TableBody", "TableCell", "TableHead", "TableHeader", "TableRow"],
  textarea: ["Textarea"],
};

const importsFor = (ui: string): ImportMap => ({
  ...Object.fromEntries(
    Object.entries(FILES).flatMap(([file, tags]) =>
      tags.map((tag) => [tag, { from: `${ui}/${file}`, typeOnly: false }]),
    ),
  ),
  useId: { from: "react", typeOnly: false },
  // What a pick needs that no shadcn component file holds: React's own, and
  // the Radix popover its list is drawn in (`pickControl`).
  useRef: { from: "react", typeOnly: false },
  Popover: { from: "radix-ui", typeOnly: false },
  ...PICK_IMPORTS,
});

/**
 * The shadcn components a set of generated files imports, as `shadcn add`
 * names them. Read back from the output rather than predicted from the form,
 * so it cannot disagree with what was written.
 */
export const componentsUsed = (
  files: readonly Readonly<{ content: string }>[],
  ui: string,
): readonly string[] =>
  Object.keys(FILES).filter((file) =>
    files.some((entry) => entry.content.includes(JSON.stringify(`${ui}/${file}`))),
  );

// ---- Labelling --------------------------------------------------------------

const id = ref("id");
const helpId = ref("helpId");

/**
 * One id per control, and a second derived from it for the line under the
 * control. `useId`, not the field's path: two forms on one page may both have
 * a `name`, and a label pointing at the other form's input is worse than none.
 */
const labelling: readonly SetupBinding[] = [
  { name: "id", init: call(ref("useId")) },
  { name: "helpId", init: { kind: "template", parts: [id, "-help"] } },
];

// Hidden from assistive technology: `required` on the control already says it.
const requiredMark: ElementNode = element(
  "span",
  [staticProp("aria-hidden", "true"), staticProp("className", "text-destructive")],
  [text("*")],
);

const describedLine = (tag: string, content: ElementNode): ElementNode =>
  element(tag, [exprProp("id", helpId)], [content]);

/**
 * The line under a control. Error first, then the description: one slot, and
 * the problem outranks the hint — the same rule the MUI output follows, so a
 * form reads the same after a change of kit.
 */
const helperLine = (error: Expr, description: ElementNode | undefined): ElementNode =>
  when(isDefined(error), describedLine("FieldError", exprNode(error)), description);

/** `aria-describedby`, present only while the line it points at is. */
const describedWhen = (present: Expr): Expr => cond(present, helpId, undefinedExpr);

// ---- Bound controls ---------------------------------------------------------

const error = member(field, "error");
const description = ref("description");

/** The line under a control: what `said` says is wrong with it, or else its description. */
const helperSaying = (said: Expr): ElementNode =>
  helperLine(
    said,
    when(isDefined(description), describedLine("FieldDescription", exprNode(description))),
  );

const controlHelper = helperSaying(error);

const controlDescribedBy = describedWhen(isDefined(binary("??", error, description)));

const invalid = exprProp("data-invalid", isDefined(error));

const controlLabel: ElementNode = element(
  "FieldLabel",
  [exprProp("htmlFor", id)],
  [exprNode(ref("label")), when(ref("required"), requiredMark)],
);

/**
 * The props `Input` and `Textarea` share. Enumerated rather than spread from a
 * helper, for the reason the MUI adapter gives: no adapter layer left in the
 * generated file, and nothing special asked of a printer that cannot spread.
 */
const inputProps = (): readonly PropBinding[] => [
  exprProp("id", id),
  exprProp("name", member(field, "name")),
  exprProp("required", ref("required")),
  exprProp("value", member(field, "value")),
  exprProp("aria-invalid", isDefined(error)),
  exprProp("aria-describedby", controlDescribedBy),
  eventProp(
    "change",
    arrow(
      ["event"],
      call(member(field, "setValue"), [member(member(ref("event"), "target"), "value")]),
    ),
  ),
  eventProp("blur", member(field, "onBlur")),
];

const fieldOf = (control: ElementNode, helper: ElementNode = controlHelper): ElementNode =>
  element("Field", [invalid], [controlLabel, control, helper]);

const textControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.text,
  props: controlProps.text(state),
  setup: [...bind(state.hooks.text.name), ...labelling],
  root: fieldOf(
    when(
      ref("multiline"),
      element("Textarea", [...inputProps(), staticProp("rows", 3)]),
      element("Input", [...inputProps(), exprProp("type", ref("type"))]),
    ),
  ),
});

const numberControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.number,
  props: controlProps.number(state),
  setup: [...bind(state.hooks.number.name), ...labelling],
  // A text input, not type="number": the browser reports "" for a half-typed
  // number, which would erase "1." and "-" as they are typed. `inputMode`
  // still brings up the numeric keypad on touch devices.
  root: fieldOf(element("Input", [...inputProps(), exprProp("inputMode", ref("inputMode"))])),
});

const dateControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.date,
  props: controlProps.date(state),
  setup: [...bind(state.hooks.date.name), ...labelling],
  root: fieldOf(element("Input", [...inputProps(), exprProp("type", ref("type"))])),
});

/**
 * Radix refuses a `SelectItem` whose value is the empty string: it keeps ""
 * for "nothing chosen, show the placeholder". So the choice that means "none"
 * carries this value in the menu and is mapped back to "" on the way out.
 */
const NONE = "__none__";

/**
 * And this one an option that is the empty string, which a schema may list
 * beside others (`["", "v1"]`): drawn as it is, the whole form threw. Its own
 * value and not `NONE`, since a menu may have both.
 */
const EMPTY = "__empty__";

const noneItem: ElementNode = element("SelectItem", [staticProp("value", NONE)], [text("None")]);

const clearing = (handle: Expr): Expr =>
  arrow(
    ["value"],
    call(member(handle, "setValue"), [
      cond(binary("===", ref("value"), lit(NONE)), lit(""), ref("value")),
    ]),
  );

/** For a choice whose options come from the schema, any of which may be "". */
const choosing = (handle: Expr): Expr =>
  arrow(
    ["value"],
    call(member(handle, "setValue"), [
      cond(
        binary(
          "||",
          binary("===", ref("value"), lit(NONE)),
          binary("===", ref("value"), lit(EMPTY)),
        ),
        lit(""),
        ref("value"),
      ),
    ]),
  );

/**
 * A Radix select moves focus into its menu when it opens, so the trigger blurs
 * while the user is still choosing. Passing that on as the field's blur would
 * show "Required" beside a menu that has only just opened. The trigger's
 * `data-state` is already "open" by then, so the blur counts only while closed.
 */
const blurWhileClosed = (handle: Expr): Expr =>
  arrow(
    ["event"],
    binary(
      "&&",
      binary(
        "===",
        call(member(member(ref("event"), "currentTarget"), "getAttribute"), [lit("data-state")]),
        lit("closed"),
      ),
      call(member(handle, "onBlur")),
    ),
  );

const select = (
  args: Readonly<{
    handle: Expr;
    required: PropBinding | undefined;
    describedBy: Expr;
    onValueChange: Expr;
    items: readonly ElementNode[];
  }>,
): ElementNode =>
  element(
    "Select",
    [
      exprProp("name", member(args.handle, "name")),
      exprProp("value", member(args.handle, "value")),
      ...(args.required === undefined ? [] : [args.required]),
      eventProp("valueChange", args.onValueChange),
    ],
    [
      element(
        "SelectTrigger",
        [
          exprProp("id", id),
          // shadcn's trigger is as wide as its text; a form's is as wide as the form.
          staticProp("className", "w-full"),
          exprProp("aria-invalid", isDefined(member(args.handle, "error"))),
          exprProp("aria-describedby", args.describedBy),
          eventProp("blur", blurWhileClosed(args.handle)),
        ],
        [element("SelectValue", [staticProp("placeholder", "Select…")])],
      ),
      element("SelectContent", [], args.items),
    ],
  );

const choiceControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.choice,
  doc: "Opening the menu is not leaving the field: the trigger's blur counts only while closed.",
  props: controlProps.choice(state),
  setup: [...bind(state.hooks.choice.name, [ref("options")]), ...labelling],
  root: fieldOf(
    select({
      handle: field,
      required: exprProp("required", ref("required")),
      describedBy: controlDescribedBy,
      onValueChange: choosing(field),
      items: [
        when(ref("clearable"), noneItem),
        {
          kind: "each",
          items: ref("options"),
          item: "option",
          key: member(ref("option"), "value"),
          // Item values are text; the hook maps the text back to the option's
          // own value, so a numeric enum is not submitted as a string.
          body: element(
            "SelectItem",
            [
              exprProp(
                "value",
                cond(
                  binary("===", member(ref("option"), "value"), lit("")),
                  lit(EMPTY),
                  call(ref("String"), [member(ref("option"), "value")]),
                ),
              ),
            ],
            [exprNode(member(ref("option"), "label"))],
          ),
        },
      ],
    }),
  ),
});

const booleanControl = (state: StateBinding): ComponentIR => ({
  name: controlNames.boolean,
  props: controlProps.boolean(state),
  setup: [...bind(state.hooks.boolean.name), ...labelling],
  // Switch first, text beside it: the horizontal Field is shadcn's own layout
  // for a toggle, with the label and its helper line stacked in FieldContent.
  root: element(
    "Field",
    [staticProp("orientation", "horizontal"), invalid],
    [
      element("Switch", [
        exprProp("id", id),
        exprProp("name", member(field, "name")),
        exprProp("checked", member(field, "value")),
        exprProp("aria-invalid", isDefined(error)),
        exprProp("aria-describedby", controlDescribedBy),
        // Radix hands over the new state itself, not an event.
        eventProp("checkedChange", member(field, "setValue")),
        eventProp("blur", member(field, "onBlur")),
      ]),
      element(
        "FieldContent",
        [],
        [element("FieldLabel", [exprProp("htmlFor", id)], [exprNode(ref("label"))]), controlHelper],
      ),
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

/** The id of a pick's list, which its box says it controls. */
const listId = ref("listId");

/** What a pick's list is anchored to (\`usePickAnchor\`). */
const anchor = ref("anchor");

/**
 * What a shadcn pick adds to the picks' shared code: what its list is
 * anchored to, the box and the button beside it, and which presses and which
 * arrivals of the focus there are not ones outside the list.
 *
 * The list closes when the focus arrives somewhere else, which the popover
 * itself tells (`onFocusOutside`), and not when the box loses it. Between the
 * two the focus is on nothing, and a dialog that holds the focus in (Radix's,
 * which shadcn's is) takes a node removed at that moment for the focused one
 * removed, and takes the focus for itself: Tab from an open list then went to
 * the dialog and not to the next control. Found in a browser; jsdom moves the
 * focus without that moment.
 */
const PICK_ANCHOR: ModuleText = {
  code: `/**
 * What a pick's list is anchored to: the box and the button beside it, and
 * what of the two is not outside the list, which would close it.
 */
const usePickAnchor = () => {
  const ref = useRef<HTMLDivElement>(null);
  const within = (event: Event): boolean =>
    ref.current?.contains(event.target as Node | null) === true;

  return {
    ref,
    /** A press in the box or on the button is not a press outside: the box is where the list is typed into. */
    pressed: (event: Event): void => {
      if (within(event)) event.preventDefault();
    },
    /**
     * The focus arriving in the box is not the focus leaving the list. On the
     * button, or anywhere else, it is: the list closes, and what was typed
     * and not chosen goes.
     */
    focused: (event: Event): void => {
      if (within(event) && event.target instanceof HTMLInputElement) event.preventDefault();
    },
    /**
     * Puts the keyboard in the box. For the button that empties it, which is
     * drawn only while the box holds something: the press that empties the
     * box takes the button away, and the focus that was on it would be on
     * nothing. The next Tab then starts from the top of the page in some
     * browsers, and in a dialog the dialog takes the focus for itself.
     */
    toBox: (): void => {
      ref.current?.querySelector("input")?.focus();
    },
  };
};`,
  uses: ["useRef"],
};

/**
 * A field that points at another record, picked with a combobox drawn here:
 * shadcn's own is built on `cmdk`, a package an app would have to add, so this
 * one is shadcn's `Input` over a list in a Radix popover, from the `radix-ui`
 * package its other components already import. What it holds is the key as
 * text, through the hook its kind of key is typed with; which records the list
 * holds, what the box shows and what each key does is the shared hook's
 * (`usePick`), and so the same as under any kit.
 *
 * It is the ARIA combobox pattern: the box has the role, says whether its list
 * is open, which list it controls and which option the keyboard is on (the
 * focus stays in the box), and the list and its options have theirs. What is
 * said of the list (searching, nothing found, showing some) is said in a
 * polite live region beside it, and shown at the foot of the list, hidden
 * there from a screen reader, which would otherwise hear it twice.
 *
 * A popover, and not a list placed under the box by hand, for Escape: in a
 * Radix dialog, as a page's form is, the dialog hears Escape before the box
 * does, and closes. A popover is a layer above the dialog, so Escape closes
 * the list and leaves the dialog open. It is not moved to the end of the page
 * (no portal), so that it stays inside the dialog for the dialog's focus and
 * for what the dialog hides from a screen reader while it is open.
 */
const drawnPick = (
  parts: Readonly<{
    /** What the `Field` it is in is told, and the label at its head. */
    field: readonly PropBinding[];
    label: ElementNode;
    /** What the box is told beside what a combobox is, before and after what it shows. */
    required: readonly PropBinding[];
    said: readonly PropBinding[];
    left: readonly PropBinding[];
    /** Whether it can be emptied now. */
    clears: Expr;
    /** What is said under it. */
    helper: ElementNode;
  }>,
): ElementNode =>
  element("Field", parts.field, [
    parts.label,
    // In an element of its own. A `Field` stretches each of its children to its own
    // width, and what Radix places the list by is one of them where nothing is
    // between: fixed to the window, so as wide as the window, and moved to the
    // window's edge to fit there with the list in it.
    element(
      "div",
      [],
      [
        element(
          "Popover.Root",
          [
            exprProp("open", member(pick, "open")),
            eventProp("openChange", raw("(open) => (open ? pick.show() : pick.leave())")),
          ],
          [
            element(
              "Popover.Anchor",
              [staticProp("asChild")],
              [
                element(
                  "div",
                  [exprProp("ref", member(anchor, "ref")), staticProp("className", "flex gap-2")],
                  [
                    // No `name`: the box holds what a record is called, and
                    // the key is held elsewhere, so a box named for the field
                    // would be read as holding its value.
                    element("Input", [
                      exprProp("id", id),
                      staticProp("role", "combobox"),
                      staticProp("autoComplete", "off"),
                      staticProp("aria-autocomplete", "list"),
                      exprProp("aria-expanded", member(pick, "open")),
                      exprProp("aria-controls", listId),
                      exprProp(
                        "aria-activedescendant",
                        raw("pick.active >= 0 ? `${id}-option-${pick.active}` : undefined"),
                      ),
                      ...parts.required,
                      exprProp("value", member(pick, "text")),
                      ...parts.said,
                      eventProp("change", raw("(event) => pick.type(event.target.value)")),
                      eventProp("keyDown", member(pick, "keyDown")),
                      eventProp("click", member(pick, "show")),
                      // Leaving the box is the field touched, and no more: the
                      // list closes when the focus arrives elsewhere (see
                      // `PICK_ANCHOR`). A press in the list is not leaving the
                      // box (see the list's `onMouseDown`).
                      ...parts.left,
                    ]),
                    when(
                      parts.clears,
                      element(
                        "Button",
                        [
                          staticProp("type", "button"),
                          staticProp("variant", "ghost"),
                          exprProp("aria-label", raw("`Clear ${label}`")),
                          // Emptied, and then the box: this button is gone
                          // once the box holds nothing (see `toBox`).
                          eventProp(
                            "click",
                            raw("() => {\n  pick.choose(null);\n  anchor.toBox();\n}"),
                          ),
                        ],
                        [text("Clear")],
                      ),
                    ),
                  ],
                ),
              ],
            ),
            element(
              "Popover.Content",
              [
                staticProp("asChild"),
                staticProp("align", "start"),
                staticProp("sideOffset", 4),
                // The focus stays in the box, where typing goes: the list is
                // reached by the keys the box reads.
                eventProp("openAutoFocus", raw("(event) => event.preventDefault()")),
                eventProp("closeAutoFocus", raw("(event) => event.preventDefault()")),
                eventProp("pointerDownOutside", member(anchor, "pressed")),
                eventProp("focusOutside", member(anchor, "focused")),
              ],
              [
                element(
                  "div",
                  [
                    // Radix gives its popover the role of a dialog. This one is
                    // only where the list is.
                    staticProp("role", "presentation"),
                    staticProp(
                      "className",
                      "z-50 w-[var(--radix-popover-trigger-width)] rounded-md border bg-popover p-1 text-popover-foreground shadow-md",
                    ),
                    // A press in the list keeps the focus in the box.
                    eventProp("mouseDown", raw("(event) => event.preventDefault()")),
                  ],
                  [
                    element(
                      "ul",
                      [
                        exprProp("id", listId),
                        staticProp("role", "listbox"),
                        exprProp("aria-label", ref("label")),
                        staticProp("className", "max-h-60 overflow-auto"),
                      ],
                      [
                        {
                          kind: "each",
                          items: member(pick, "offered"),
                          item: "option",
                          index: "index",
                          key: member(ref("option"), "value"),
                          body: element(
                            "li",
                            [
                              exprProp("id", raw("`${id}-option-${index}`")),
                              staticProp("role", "option"),
                              // The option the keyboard is on is the one the
                              // pattern marks selected; what is held is in the box.
                              exprProp(
                                "aria-selected",
                                binary("===", ref("index"), member(pick, "active")),
                              ),
                              exprProp(
                                "data-active",
                                binary("===", ref("index"), member(pick, "active")),
                              ),
                              staticProp(
                                "className",
                                "cursor-default rounded-sm px-2 py-1.5 text-sm data-[active=true]:bg-accent data-[active=true]:text-accent-foreground",
                              ),
                              eventProp("click", raw("() => pick.choose(option)")),
                            ],
                            [exprNode(member(ref("option"), "label"))],
                          ),
                        },
                      ],
                    ),
                    when(
                      isDefined(member(pick, "status")),
                      element(
                        "p",
                        [
                          staticProp("aria-hidden", "true"),
                          staticProp("className", "px-2 py-1.5 text-sm text-muted-foreground"),
                        ],
                        [exprNode(member(pick, "status"))],
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ],
        ),
      ],
    ),
    // Always there, empty or not, so that what comes into it is read out:
    // a live region that arrives with its words in it is often not.
    element(
      "span",
      [
        staticProp("role", "status"),
        staticProp("aria-live", "polite"),
        staticProp("className", "sr-only"),
      ],
      [exprNode(member(pick, "status"))],
    ),
    parts.helper,
  ]);

/** What is held by whoever the pick is bound to, and it is not nothing. */
const holdsOne = (value: Expr): Expr => binary("!==", value, lit(""));

const PICK_SETUP: ComponentIR["setup"] = [
  ...labelling,
  { name: "listId", init: { kind: "template", parts: [id, "-list"] } },
  { name: "anchor", init: call(ref("usePickAnchor")) },
];

const pickControl =
  (kind: PickKind) =>
  (state: StateBinding): ComponentIR => ({
    name: pickNames[kind],
    props: pickProps(kind, state),
    setup: [...pickSetup(kind, state), ...PICK_SETUP],
    root: drawnPick({
      field: [invalid],
      label: controlLabel,
      required: [exprProp("required", ref("required"))],
      said: [
        exprProp("aria-invalid", isDefined(error)),
        exprProp(
          "aria-describedby",
          describedWhen(isDefined(binary("??", ref(PICK_SAID), description))),
        ),
      ],
      left: [eventProp("blur", member(field, "onBlur"))],
      clears: binary("&&", ref("clearable"), holdsOne(member(field, "value"))),
      // The pick's own words for what is wrong (`PICK_SAID`), and not the
      // field's error as typing would be told it.
      helper: helperSaying(ref(PICK_SAID)),
    }),
  });

/**
 * The same combobox over a list. It can always be emptied, which is how the list stops
 * being narrowed by it. Wider than the controls beside it, and a row to itself on a
 * phone: what it shows is what a record is called, with the button that empties it beside.
 */
const listPick: UiAdapter["listPick"] = (name) => ({
  name,
  doc: "A control over the list that picks another record by what it is called, and holds its key.",
  props: listPickProps,
  setup: [...listPickSetup, ...PICK_SETUP],
  root: drawnPick({
    field: [
      staticProp("className", "w-full sm:w-64"),
      exprProp("data-invalid", isDefined(member(LIST_HELD, "error"))),
    ],
    label: element("FieldLabel", [exprProp("htmlFor", id)], [exprNode(ref("label"))]),
    required: [],
    said: [
      exprProp("aria-invalid", isDefined(member(LIST_HELD, "error"))),
      exprProp("aria-describedby", describedWhen(isDefined(member(LIST_HELD, "error")))),
    ],
    left: [],
    clears: holdsOne(member(LIST_HELD, "value")),
    helper: helperLine(member(LIST_HELD, "error"), undefined),
  }),
});

const PICKS: Readonly<Record<PickKind, (state: StateBinding) => ComponentIR>> = {
  text: pickControl("text"),
  number: pickControl("number"),
};

/**
 * A record another one points at. A link of the page's own where it has a
 * page, as the way back from a record's page is drawn, and otherwise its
 * words alone.
 */
const pointed: UiAdapter["pointed"] = ({ label, link }) =>
  when(
    isDefined(link),
    element(
      "a",
      [
        exprProp("href", member(link, "href")),
        eventProp("click", member(link, "onClick")),
        // Underlined as it stands, and not only under a pointer: it is among
        // plain words in a table, and a colour of its own is not something
        // this kit gives a link.
        staticProp(
          "className",
          "underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-current",
        ),
      ],
      [exprNode(label)],
    ),
    exprNode(label),
  );

// ---- Chrome -----------------------------------------------------------------

const group = (children: readonly ElementNode[]): ElementNode =>
  element("FieldGroup", [], children);

const legend = (node: FieldNode, props: readonly PropBinding[] = []): readonly ElementNode[] => [
  element("FieldLegend", props, [text(node.label)]),
  ...(node.description === undefined
    ? []
    : [element("FieldDescription", [], [text(node.description)])]),
];

const section: UiAdapter["section"] = ({ field: node, children }) =>
  element("FieldSet", [], [...legend(node), group(children)]);

/**
 * How many columns a section has at each width of the screen, as Tailwind's
 * own classes: one on a phone, two from `sm`, and the third only from `lg`,
 * where there is room for three controls somebody can type in. Whole class
 * names, each written out: Tailwind finds the classes an app uses by reading
 * its source for them, and one put together from parts is one it never sees.
 *
 * The gap down the section is a `FieldGroup`'s own between fields, so a
 * section in columns and one in a single column are spaced alike.
 */
const SECTION_COLUMNS: Readonly<Record<2 | 3, string>> = {
  2: "grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2",
  3: "grid grid-cols-1 items-start gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3",
};

/**
 * One section of a form that was given a layout: a `FieldSet` under its
 * title, as a group of the schema's own is, and its fields in a grid. The
 * grid is a plain `div` and not a `FieldGroup` handed other classes: that
 * component is a column by its own, and which of the two would win is the
 * app's `cn` to decide.
 */
const formSection: UiAdapter["formSection"] = ({ title, columns, cells }) => {
  const fields =
    columns === 1
      ? group(cells.map((cell) => cell.node))
      : element(
          "div",
          [staticProp("className", SECTION_COLUMNS[columns])],
          cells.map((cell) =>
            cell.wide
              ? element("div", [staticProp("className", "col-span-full")], [cell.node])
              : cell.node,
          ),
        );

  return title === undefined
    ? fields
    : element("FieldSet", [], [element("FieldLegend", [], [text(title)]), fields]);
};

const list: UiAdapter["list"] = ({ field: node, rowLabel, handle, index, row }) =>
  element(
    "FieldSet",
    [],
    [
      // A list's heading sits among fields, so it is set at a label's size.
      ...legend(node, [staticProp("variant", "label")]),
      {
        kind: "each",
        items: member(handle, "ids"),
        item: "rowId",
        index,
        key: ref("rowId"),
        // Bottom-aligned, so the button sits level with a row's last input
        // rather than with the label above its first.
        body: element(
          "div",
          [staticProp("className", "flex items-end gap-3")],
          [
            group(row),
            element(
              "Button",
              [
                staticProp("type", "button"),
                staticProp("variant", "ghost"),
                eventProp("click", arrow([], call(member(handle, "remove"), [ref(index)]))),
              ],
              [text("Remove")],
            ),
          ],
        ),
      },
      when(
        isDefined(member(handle, "error")),
        element("FieldError", [], [exprNode(member(handle, "error"))]),
      ),
      element(
        "Button",
        [
          staticProp("type", "button"),
          staticProp("variant", "outline"),
          // A FieldSet is a column, and a column stretches its children.
          staticProp("className", "self-start"),
          eventProp("click", member(handle, "append")),
        ],
        [text(`Add ${rowLabel.toLowerCase()}`)],
      ),
    ],
  );

const variants: UiAdapter["variants"] = ({ field: node, handle, branches }) => {
  const required = mustBeFilled(node);
  const variantError = member(handle, "error");

  return group([
    // The same select a choice field gets, bound straight to the variant
    // handle. Its options are fixed by the schema, so they are written out
    // rather than mapped from a prop.
    element(
      "Field",
      [exprProp("data-invalid", isDefined(variantError))],
      [
        element(
          "FieldLabel",
          [exprProp("htmlFor", id)],
          [text(node.label), ...(required ? [requiredMark] : [])],
        ),
        select({
          handle,
          required: required ? staticProp("required") : undefined,
          // With a description there is always a line to point at.
          describedBy:
            node.description === undefined ? describedWhen(isDefined(variantError)) : helpId,
          // A union the schema lets stay unset needs a way back to unset.
          onValueChange: required ? member(handle, "setValue") : clearing(handle),
          items: [
            ...(required ? [] : [noneItem]),
            ...branches.map((branch) =>
              element(
                "SelectItem",
                [staticProp("value", String(branch.tag))],
                [text(branch.label)],
              ),
            ),
          ],
        }),
        helperLine(
          variantError,
          node.description === undefined
            ? undefined
            : describedLine("FieldDescription", text(node.description)),
        ),
      ],
    ),
    // A branch that is only its tag has nothing more to show.
    ...branches
      .filter((branch) => branch.children.length > 0)
      .map((branch) =>
        when(
          binary("===", member(handle, "value"), lit(String(branch.tag))),
          group(branch.children),
        ),
      ),
  ]);
};

const form: UiAdapter["form"] = ({ handle, onSubmit, submitLabel, onCancel, children }) =>
  element(
    "form",
    [
      // The schema validates; the browser's own bubbles would only race it.
      staticProp("noValidate"),
      eventProp("submit", call(member(handle, "handleSubmit"), [onSubmit])),
    ],
    [
      group([
        ...children,
        when(
          isDefined(member(handle, "error")),
          element(
            "Alert",
            [staticProp("variant", "destructive")],
            [element("AlertDescription", [], [exprNode(member(handle, "error"))])],
          ),
        ),
        // Horizontal, so the button keeps its own width instead of the form's.
        element(
          "Field",
          [staticProp("orientation", "horizontal")],
          [
            element(
              "Button",
              [staticProp("type", "submit"), exprProp("disabled", member(handle, "submitting"))],
              [exprNode(submitLabel)],
            ),
            // Not disabled while a submit is on its way: walking away from a
            // slow save is allowed, and the save is not undone by it.
            when(
              isDefined(onCancel),
              element(
                "Button",
                [
                  staticProp("type", "button"),
                  staticProp("variant", "outline"),
                  eventProp("click", onCancel),
                ],
                [text("Cancel")],
              ),
            ),
          ],
        ),
      ]),
    ],
  );

/**
 * What the dialog a form is opened in is told of its width, by the most
 * columns the form has: nothing for one, which leaves the kit's own, and two
 * of Tailwind's wider sizes for two and three. After the kit's own class, so
 * that the app's `cn` lets it win.
 */
const EDITOR_WIDTH: Readonly<Record<1 | 2 | 3, string>> = {
  1: "",
  2: " sm:max-w-2xl",
  3: " sm:max-w-4xl",
};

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

const END = staticProp("className", "text-right");

/**
 * A value that is words may take more than one line. The kit's cell keeps
 * everything on one, and a record with a paragraph in it then pushed every
 * column after it out of sight, the row's own buttons with them. A number
 * stays on one line: broken in two it is two numbers.
 */
const WORDS = staticProp("className", "whitespace-normal");

/**
 * A paragraph, which is also kept from being the column that gives way: on a
 * phone it came out a word a line, and one record filled the screen.
 */
const PROSE = staticProp("className", "min-w-48 whitespace-normal");

/**
 * The column of a row's buttons, held at the end of what can be seen while
 * the other columns scroll under it. On a phone it was the column past the
 * edge, and nothing said there was more to the side. Where the table fits, a
 * held column is where it was.
 *
 * It needs a surface of its own, or what scrolls under it shows through: the
 * page's. A table set down on another colour gives these cells that colour.
 * It is held a pixel past the edge, which the container cuts off: a column is
 * seldom a whole number of pixels wide, and where it was rounded down, what
 * is under it showed in the last one.
 */
const HELD = "sticky -right-px bg-background text-right";
const HELD_HEADING = staticProp("className", HELD);

/**
 * And in a row the kit tints under the pointer. The tint is the row's own
 * background, which the cell's covers, so the cell lays the same one over its
 * surface: before its content, and behind it, since a cell that is held is a
 * layer of its own.
 */
const HELD_BUTTONS = staticProp(
  "className",
  `${HELD} before:absolute before:inset-0 before:-z-10 before:transition-colors group-hover/row:before:bg-muted/50`,
);

/** A column's heading as its words and nothing else. */
const plainHeading = (column: TableColumn): ElementNode =>
  element("TableHead", column.numeric ? [END] : [], [text(column.header)]);

/**
 * The arrows a heading that sorts is drawn with: up for from the smallest,
 * down for from the largest, and both for a column the rows could be put in
 * order of and are not. Written into the component as the characters
 * themselves.
 */
const ARROWS = { ascending: "↑", descending: "↓", either: "↕" } as const;

/**
 * What stands beside the words of a heading that sorts: which way the rows
 * are in order of it, or that they could be. A character and not an icon,
 * because an icon is a package (shadcn's own tables draw theirs with
 * lucide-react) and a table should not be what makes a project install one.
 * Hidden from a screen reader, which is told by the cell's `aria-sort` and
 * would otherwise read out the name of an arrow.
 */
const sortGlyph = (sort: NonNullable<TableColumn["sort"]>): ElementNode =>
  element(
    "span",
    [staticProp("aria-hidden", "true")],
    [
      exprNode(
        cond(
          sort.active,
          cond(sort.descending, lit(ARROWS.descending), lit(ARROWS.ascending)),
          lit(ARROWS.either),
        ),
      ),
    ],
  );

/**
 * A column's heading. Where the list can be put in order of the column and
 * the table was handed something to sort with, the words are a button: the
 * kit's own, which the table already draws a row's actions with, as a ghost
 * so that it reads as a heading that can be pressed and not as a control set
 * down in one. `type="button"`, for the reason the actions have it.
 *
 * The button's own padding would set its words in from the column they head,
 * so it is pulled back by that much, on the side the column's values sit on.
 */
const columnHeading = (column: TableColumn): ElementNode =>
  column.sort === undefined
    ? plainHeading(column)
    : when(
        column.sort.offered,
        element(
          "TableHead",
          [...(column.numeric ? [END] : []), exprProp("aria-sort", column.sort.direction)],
          [
            element(
              "Button",
              [
                staticProp("type", "button"),
                staticProp("variant", "ghost"),
                staticProp("size", "sm"),
                staticProp("className", column.numeric ? "-mr-3" : "-ml-3"),
                eventProp("click", column.sort.press),
              ],
              [text(column.header), sortGlyph(column.sort)],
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
    "Table",
    [staticProp("aria-label", label)],
    [
      element(
        "TableHeader",
        [],
        [
          element(
            "TableRow",
            [],
            [
              ...columns.map((column) => ofColumn(column, columnHeading(column))),
              ...actionCells(actions, (present) =>
                when(present, element("TableHead", [HELD_HEADING], [text("Actions")])),
              ),
            ],
          ),
        ],
      ),
      element(
        "TableBody",
        [],
        [
          // In the table and not in place of it: the headings still say what
          // would be here, and a screen reader still finds a table.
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
                    // Quieter than a record would be, with room round it. At
                    // the start of the line and not in the middle, where the
                    // kit's own data table has it: the middle of a table that
                    // scrolls sideways is off a phone's screen.
                    staticProp("className", "py-6 text-muted-foreground"),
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
              // Named, for the held cell to know the pointer is over the row.
              actions.length === 0 ? [] : [staticProp("className", "group/row")],
              [
                ...columns.map((column) =>
                  ofColumn(
                    column,
                    element(
                      "TableCell",
                      [column.numeric ? END : column.prose === true ? PROSE : WORDS],
                      [column.content ?? exprNode(column.cell)],
                    ),
                  ),
                ),
                ...actionCells(actions, (present) =>
                  when(
                    present,
                    element(
                      "TableCell",
                      [HELD_BUTTONS],
                      [
                        element(
                          "div",
                          // Under one another where the table is short of
                          // room on a phone: three side by side are two
                          // thirds of its width, and held, so taken from
                          // every other column.
                          [
                            staticProp(
                              "className",
                              "flex flex-wrap justify-end gap-2 sm:flex-nowrap",
                            ),
                          ],
                          actions.map((action) =>
                            when(
                              action.offered === undefined
                                ? isDefined(action.handler)
                                : binary("&&", isDefined(action.handler), action.offered),
                              element(
                                "Button",
                                [
                                  staticProp("type", "button"),
                                  staticProp("variant", "outline"),
                                  staticProp("size", "sm"),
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
                      ],
                    ),
                  ),
                ),
              ],
            ),
          },
        ],
      ),
    ],
  );

// ---- One record ---------------------------------------------------------------

/** Said where something is not there: quieter than a value, so it is not taken for one. */
const quiet = (words: string): ElementNode =>
  element("p", [staticProp("className", "text-muted-foreground text-sm")], [text(words)]);

/**
 * A group's name, or a list's. A level under the dialog's title where it is
 * the record's own, and one further in for a group inside a list. Fixed, and
 * not a prop: the place this is drawn by what is generated is a dialog, whose
 * title is the level above.
 */
const partHeading = (words: string, depth: number): ElementNode =>
  element(
    depth === 0 ? "h3" : "h4",
    [staticProp("className", depth === 0 ? "text-base font-medium" : "text-sm font-medium")],
    [text(words)],
  );

const under = (children: readonly ElementNode[]): ElementNode =>
  element("div", [staticProp("className", "flex flex-col gap-2")], children);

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
        "dl",
        // Names in one column, as wide as the longest of them, and values in
        // the rest. A description list, which is what it is: a screen reader
        // then says which value goes with which name.
        [
          staticProp(
            "className",
            "grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm",
          ),
        ],
        part.entries.flatMap((entry) =>
          whereHeld(entry.present, [
            element("dt", [staticProp("className", "text-muted-foreground")], [text(entry.term)]),
            element(
              "dd",
              // A value keeps the line breaks it was written with, and breaks
              // inside a word where it must: one long address with no space in
              // it would otherwise push the dialog wider than the window.
              [staticProp("className", "whitespace-pre-wrap break-words")],
              [entry.content ?? exprNode(entry.value)],
            ),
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
              "ul",
              [staticProp("className", "list-disc pl-6 text-sm")],
              [
                {
                  kind: "each",
                  items: part.items,
                  item: part.item,
                  index: part.index,
                  key: ref(part.index),
                  body: element("li", [], [exprNode(part.each.value)]),
                },
              ],
            )
          : element(
              "ol",
              // Numbered: an item has no name of its own, and "the third
              // line" is how one is pointed at.
              [staticProp("className", "flex list-decimal flex-col gap-2 pl-6 text-sm")],
              [
                {
                  kind: "each",
                  items: part.items,
                  item: part.item,
                  index: part.index,
                  key: ref(part.index),
                  body: element("li", [], itemParts(site, part.each, depth + 1)),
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

const details: UiAdapter["details"] = (site) =>
  element(
    "div",
    [staticProp("className", "flex flex-col gap-4")],
    [
      ...site.parts.map((part) => drawPart(site, part, 0)),
      ...(site.blank === undefined ? [] : [when(site.blank.when, quiet(site.blank.words))]),
    ],
  );

// ---- A page of records ----------------------------------------------------------

type ListFilters = NonNullable<ListPageSite["filters"]>;

/**
 * What "not narrowed by this" is called in a menu. Radix keeps "" for
 * "nothing chosen", as `NONE` says of a form's own select, so the choice that
 * means every record carries this in the menu and is "" everywhere else.
 */
const ANY = "__any__";

/**
 * An id for one control over the list, for its label to point at. Fixed text
 * built on the page's own prefix, and not `useId`: these are drawn in the
 * page's markup, where there is one of each, and a hook for each would be a
 * line of setup per field.
 */
const filterId = (page: string, name: string): string =>
  `${page}-filter-${name.replace(/[^A-Za-z0-9]+/g, "-")}`;

const filterField = (page: string, field: ListFilters["fields"][number]): ElementNode =>
  field.pick === undefined
    ? filterBox(page, field)
    : when(
        isDefined(field.pick.from),
        field.pick.drawn,
        field.pick.typed ? filterBox(page, field) : undefined,
      );

const filterBox = (page: string, field: ListFilters["fields"][number]): ElementNode => {
  const id = filterId(page, field.name);
  const { control, error } = field;

  return element(
    "Field",
    // As wide as a short value needs, and all the same, so that the row reads
    // as a row. A `Field` is as wide as what holds it unless told. On a
    // phone two stand side by side: one under another, they filled the
    // screen before the first record.
    [
      staticProp("className", "w-[calc(50%-0.375rem)] sm:w-48"),
      ...(error === undefined ? [] : [exprProp("data-invalid", isDefined(error))]),
    ],
    [
      element("FieldLabel", [staticProp("htmlFor", id)], [text(field.label)]),
      control.kind === "choice"
        ? element(
            "Select",
            [
              exprProp("value", cond(binary("===", field.value, lit("")), lit(ANY), field.value)),
              eventProp(
                "valueChange",
                arrow(
                  ["value"],
                  call(field.change, [
                    cond(binary("===", ref("value"), lit(ANY)), lit(""), ref("value")),
                  ]),
                ),
              ),
            ],
            [
              element(
                "SelectTrigger",
                [staticProp("id", id), staticProp("className", "w-full")],
                [element("SelectValue")],
              ),
              element(
                "SelectContent",
                [],
                [
                  element("SelectItem", [staticProp("value", ANY)], [text("Any")]),
                  // "" is the filter left alone, here and in the address of the
                  // list, so there is no asking for records that hold it.
                  ...control.options
                    .filter((option) => option.value !== "")
                    .map((option) =>
                      element(
                        "SelectItem",
                        [staticProp("value", option.value)],
                        [text(option.label)],
                      ),
                    ),
                ],
              ),
            ],
          )
        : element("Input", [
            staticProp("id", id),
            // Text, and not type="number": see the form's own number control.
            ...(control.kind === "number" ? [staticProp("inputMode", "numeric")] : []),
            exprProp("value", field.value),
            ...(error === undefined
              ? []
              : [
                  exprProp("aria-invalid", isDefined(error)),
                  exprProp(
                    "aria-describedby",
                    cond(isDefined(error), lit(`${id}-help`), undefinedExpr),
                  ),
                ]),
            eventProp(
              "change",
              arrow(
                ["event"],
                call(field.change, [member(member(ref("event"), "target"), "value")]),
              ),
            ),
          ]),
      ...(error === undefined
        ? []
        : [
            when(
              isDefined(error),
              element("FieldError", [staticProp("id", `${id}-help`)], [exprNode(error)]),
            ),
          ]),
    ],
  );
};

/**
 * What makes an `Input` the control for one end of each kind of range.
 *
 * A number is typed into a box of text, and not one of type="number", for the
 * reason the form's own number control gives. What differs between the two is
 * the keypad a touch device brings up: one with a decimal point for a number
 * that may have a fraction.
 *
 * A day is the browser's own date control, which `Input` passes its `type`
 * to: no calendar is added to the project for it. It is told the first day
 * there is to ask about and the last, so that it offers no year the routes do
 * not read: left to itself a browser lets the year run to six digits. That is
 * advice to the browser, and the state still checks what the control comes
 * to hold.
 *
 * No `default` arm: a new kind of control has to say here how it is drawn.
 */
const rangeInput = (control: ListRangeControl): readonly PropBinding[] => {
  switch (control.kind) {
    case "whole":
      return [staticProp("inputMode", "numeric")];
    case "decimal":
      return [staticProp("inputMode", "decimal")];
    case "day":
      return [
        staticProp("type", "date"),
        staticProp("min", control.first),
        staticProp("max", control.last),
      ];
  }
};

/**
 * An id for one end of a range, for its label and its error to point at. By
 * the range's place among the ranges, and not by its field's name as a
 * field's own control is: a name is whatever the schema called it, and the
 * end of a range called `total` would otherwise share an id with a field
 * called `total-from`.
 */
const rangeId = (page: string, place: number, end: "from" | "to"): string =>
  `${page}-range-${place + 1}-${end}`;

/**
 * One end of a range: a label that says the field and which end of it, the
 * box, and under it what is wrong with what the box holds. The box points at
 * that by id while there is something wrong, and says it is invalid.
 */
const rangeEnd = (id: string, control: ListRangeControl, end: ListRangeEndSite): ElementNode =>
  element(
    "Field",
    // Narrower than a field's own control, and both ends the same: the two
    // are read as a pair.
    [
      staticProp("className", "w-[calc(50%-0.25rem)] sm:w-40"),
      exprProp("data-invalid", isDefined(end.error)),
    ],
    [
      element("FieldLabel", [staticProp("htmlFor", id)], [text(end.label)]),
      element("Input", [
        staticProp("id", id),
        ...rangeInput(control),
        exprProp("value", end.value),
        exprProp("aria-invalid", isDefined(end.error)),
        exprProp("aria-describedby", cond(isDefined(end.error), lit(`${id}-help`), undefinedExpr)),
        eventProp(
          "change",
          arrow(["event"], call(end.change, [member(member(ref("event"), "target"), "value")])),
        ),
      ]),
      when(
        isDefined(end.error),
        element("FieldError", [staticProp("id", `${id}-help`)], [exprNode(end.error)]),
      ),
    ],
  );

/**
 * The two ends of a range, side by side and closer together than the fields
 * are, as one group that is named for the field. A `div` with the role, and
 * not the kit's `FieldSet`: its legend would be a third line of text over two
 * labels that each already say the field's name.
 *
 * On a phone the pair takes a line to itself and each end half of it.
 */
const rangeGroup = (page: string, range: ListRangeSite, place: number): ElementNode =>
  element(
    "div",
    [
      staticProp("role", "group"),
      staticProp("aria-label", range.label),
      staticProp("className", "flex w-full flex-wrap items-start gap-2 sm:w-auto"),
    ],
    [
      rangeEnd(rangeId(page, place, "from"), range.control, range.from),
      rangeEnd(rangeId(page, place, "to"), range.control, range.to),
    ],
  );

/**
 * Level with the controls: a `FieldLabel` is 1.375 lines of 0.875rem, and the
 * gap under it three of Tailwind's steps, which are smaller in an app that
 * asks for less room ("density"). No one class says both, and a button a few
 * pixels off the box beside it is seen. The step is said beside its name for
 * Tailwind 3, which has no such variable.
 */
const FILTER_BUTTONS = "flex gap-2 sm:mt-[calc(1.203125rem+var(--spacing,0.25rem)*3)]";

/** A row of controls: wrapped where they do not fit, and from the top. */
const FILTER_ROW = "flex flex-wrap items-start gap-3";

/**
 * The controls over the list, as a form of their own: Enter in any of them
 * asks, and so does the button. Named as a search, which is the landmark a
 * screen reader's user goes to for this. The buttons stand at the top of the
 * row, a label and its gap down (`FILTER_BUTTONS`), so that a line of help
 * under one field does not move them. On a phone they have a line of their
 * own, and nothing beside them to be level with.
 */
const filterBar = (page: string, filters: ListFilters): ElementNode => {
  // Controls as they stand in a row: the fields, then the ranges. A range's
  // id is made of its place among all the ranges (`rangeId`), so those
  // folded away count on from the row's.
  const controls = (
    fields: ListFilters["fields"],
    ranges: ListFilters["ranges"],
    before: number,
  ): readonly ElementNode[] => [
    ...fields.map((field) =>
      field.shown === undefined
        ? filterField(page, field)
        : when(field.shown, filterField(page, field)),
    ),
    ...ranges.map((range, place) => rangeGroup(page, range, before + place)),
  ];
  const form = (laid: string): readonly PropBinding[] => [
    staticProp("role", "search"),
    staticProp("aria-label", "Narrow the list"),
    staticProp("className", laid),
    eventProp("submit", filters.apply),
  ];
  const row = [
    ...controls(filters.fields, filters.ranges, 0),
    element(
      "div",
      [staticProp("className", FILTER_BUTTONS)],
      [
        element(
          "Button",
          [staticProp("type", "submit"), staticProp("variant", "outline")],
          [text("Apply")],
        ),
        element(
          "Button",
          [
            staticProp("type", "button"),
            staticProp("variant", "ghost"),
            exprProp("disabled", binary("===", filters.clear, undefinedExpr)),
            eventProp("click", filters.clear),
          ],
          [text("Clear")],
        ),
        // Draws the controls that are folded away, and folds them away
        // again. It says which it will do, and whether what it opens is open.
        // Last, so that nothing is moved by its words changing, and so that
        // what it opens, which follows the row, is where the keyboard goes
        // from it.
        ...(filters.more === undefined
          ? []
          : [
              element(
                "Button",
                [
                  staticProp("type", "button"),
                  staticProp("variant", "ghost"),
                  exprProp("aria-expanded", filters.more.open),
                  eventProp("click", filters.more.toggle),
                ],
                [exprNode(filters.more.label)],
              ),
            ]),
      ],
    ),
  ];

  // Where some are folded away the form is the row and, under it while they
  // are drawn, a second row of those: in the same form, so that Enter in one
  // of them asks as well. That row is a group with a name, for whoever comes
  // to one of its controls and is told what they are among.
  return filters.more === undefined
    ? element("form", form(FILTER_ROW), row)
    : element("form", form("flex flex-col gap-3"), [
        element("div", [staticProp("className", FILTER_ROW)], row),
        when(
          filters.more.open,
          element(
            "div",
            [
              staticProp("role", "group"),
              staticProp("aria-label", "More filters"),
              staticProp("className", FILTER_ROW),
            ],
            controls(filters.more.fields, filters.more.ranges, filters.ranges.length),
          ),
        ),
      ]);
};

/**
 * Opened with the focus on the dialog and in none of its fields. Radix puts it
 * in the first one, and that field is then left by whatever is pressed next:
 * it says it is required, the line it says it in moves the form down under
 * the pointer, and what was pressed is not what the pointer is let go on. The
 * first press was lost, on a switch, on a choice and on Cancel alike.
 */
const FOCUS_THE_DIALOG = eventProp(
  "openAutoFocus",
  raw(
    "(event) => { event.preventDefault(); if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus(); }",
  ),
);

/** Shut by whatever the kit shuts a dialog with (Escape, its own close button), which reports it as "no longer open". */
const onShut = (shut: Expr): PropBinding =>
  eventProp("openChange", arrow(["open"], cond(ref("open"), undefinedExpr, call(shut))));

/** Drawn whether or not there is such a page, and disabled where there is not. */
const pageButton = (label: string, handler: Expr): ElementNode =>
  element(
    "Button",
    [
      staticProp("type", "button"),
      staticProp("variant", "outline"),
      staticProp("size", "sm"),
      exprProp("disabled", binary("===", handler, undefinedExpr)),
      eventProp("click", handler),
    ],
    [text(label)],
  );

/**
 * A button inside an `Alert`: in the page's own colour, since what is red there
 * is what went wrong and not the way on from it, and clear of the words.
 */
const IN_ALERT = staticProp("className", "mt-1 text-foreground");

/** What went wrong, and the one thing to do about it. Nothing where nothing has. */
const problemBanner = (problem: Expr, reload: Expr): ElementNode =>
  when(
    isDefined(problem),
    element(
      "Alert",
      [staticProp("variant", "destructive")],
      [
        // The button inside the description: an Alert is a grid that has a
        // place for a title and a description and for nothing else.
        element(
          "AlertDescription",
          [],
          [
            element("p", [], [exprNode(problem)]),
            element(
              "Button",
              [
                staticProp("type", "button"),
                staticProp("variant", "outline"),
                staticProp("size", "sm"),
                IN_ALERT,
                eventProp("click", reload),
              ],
              [text("Load again")],
            ),
          ],
        ),
      ],
    ),
  );

/** What a page for one record is told of the moves its record's state allows, where it has such a state. */
type MovesSite = NonNullable<DetailsPageSite["moves"]>;

/**
 * What came of the last move, and the moves there are now, under the record.
 *
 * Each sentence takes a ref: the state puts focus there when the button that
 * was pressed has gone with the word it moved the record from, so each can
 * be focused and neither is a stop on the way through the page
 * (`tabIndex={-1}`). One that was made is a status, said when whoever
 * listens is next idle, and plain text: the kit has no component for good
 * news. It is a `div`, as the `Alert` is, so that one ref serves both. One that was not is the kit's `Alert`, drawn as every refusal on
 * these pages is. Its role is written out, though the component gives it
 * one, so that the markup says what it is whichever copy of the component a
 * project holds.
 *
 * The buttons are a group named by the words over them. Each is a real
 * button, so it is reached and pressed by keyboard as any other is. While a
 * move is under way all of them are disabled and the one pressed says so to
 * whatever reads the page (`aria-busy`). No group is drawn where there is no
 * move to make: a name with nothing under it would be read out and lead
 * nowhere.
 */
const movesOf = (site: MovesSite): readonly ElementNode[] => [
  when(
    isDefined(site.made),
    element(
      "div",
      [
        staticProp("role", "status"),
        staticProp("tabIndex", -1),
        exprProp("ref", site.said),
        staticProp("className", "text-sm font-medium"),
      ],
      [exprNode(site.made)],
    ),
  ),
  when(
    isDefined(site.refused),
    element(
      "Alert",
      [
        staticProp("variant", "destructive"),
        staticProp("role", "alert"),
        staticProp("tabIndex", -1),
        exprProp("ref", site.said),
      ],
      [element("AlertDescription", [], [element("p", [], [exprNode(site.refused)])])],
    ),
  ),
  when(
    binary("!==", member(site.items, "length"), lit(0)),
    element(
      "div",
      [
        staticProp("role", "group"),
        staticProp("aria-labelledby", site.id),
        // Onto a second line where a phone has no room for them in one.
        staticProp("className", "flex flex-wrap items-center gap-2"),
      ],
      [
        element(
          "p",
          [staticProp("id", site.id), staticProp("className", "text-muted-foreground text-sm")],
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
              staticProp("type", "button"),
              staticProp("variant", "outline"),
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
  under,
}) =>
  element(
    "div",
    [staticProp("className", "flex flex-col gap-4")],
    [
      when(
        back.given,
        // An anchor of the page's own and not the kit's Button: it leads to an
        // address, and is to be opened in a tab or copied like any other link.
        element(
          "a",
          [
            exprProp("href", back.href),
            eventProp("click", back.follow),
            staticProp(
              "className",
              "text-muted-foreground self-start text-sm underline-offset-4 hover:underline",
            ),
          ],
          [text(back.label)],
        ),
      ),
      element(
        "h1",
        [staticProp("className", "text-2xl font-semibold tracking-tight")],
        [text(title)],
      ),
      problemBanner(problem, reload),
      when(
        loading.shown,
        // A status, so that a screen reader is told the page is not empty but waiting.
        element(
          "p",
          [staticProp("className", "text-muted-foreground text-sm"), staticProp("role", "status")],
          [text(loading.label)],
        ),
      ),
      body,
      ...(moves === undefined ? [] : movesOf(moves)),
      ...(under === undefined ? [] : [under]),
    ],
  );

/** What a list page is told of its Import button, where it has one. */
type ImportSite = NonNullable<ListPageSite["import"]>;

/**
 * The Import button, drawn as Export is, and the browser's own file picker it
 * opens, which is never drawn: a file input is drawn by each browser its own
 * way, and shadcn's `Input` would draw it as a box. The button is a button,
 * so it is reached and pressed by keyboard as any other is. Neither is drawn
 * for someone who may not create. While a file is on its way the button is
 * disabled and says so.
 */
const importButton = (site: ImportSite): readonly ElementNode[] => [
  when(
    isDefined(site.handler),
    element(
      "Button",
      [
        staticProp("type", "button"),
        staticProp("variant", "outline"),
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
 * stays until it is dismissed, or another file is picked.
 */
const importOutcome = (site: ImportSite): ElementNode => {
  const stored = member(site.outcome, "stored");
  const issues = member(site.outcome, "issues");

  return when(
    isDefined(site.outcome),
    element(
      "Alert",
      [
        exprProp("variant", cond(stored, lit("default"), lit("destructive"))),
        exprProp("role", cond(stored, lit("status"), lit("alert"))),
      ],
      [
        // Everything inside the description: an Alert is a grid that has a
        // place for a title and a description and for nothing else.
        element(
          "AlertDescription",
          [],
          [
            element("p", [], [exprNode(member(site.outcome, "said"))]),
            when(
              binary("!==", member(issues, "length"), lit(0)),
              element(
                "ul",
                [staticProp("className", "list-disc pl-4")],
                [
                  {
                    kind: "each",
                    items: issues,
                    item: "issue",
                    index: "at",
                    // The routes' own order, which does not change while it
                    // is shown: an issue is where it is in the list.
                    key: ref("at"),
                    body: element("li", [], [exprNode(ref("issue"))]),
                  },
                ],
              ),
            ),
            element(
              "Button",
              [
                staticProp("type", "button"),
                staticProp("variant", "outline"),
                staticProp("size", "sm"),
                IN_ALERT,
                eventProp("click", site.dismiss),
              ],
              [text("Dismiss")],
            ),
          ],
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
  element(
    "div",
    [staticProp("className", "flex items-center justify-end gap-2")],
    [
      element(
        "p",
        [
          staticProp("className", "text-sm"),
          staticProp("aria-live", "polite"),
          staticProp("aria-atomic", "true"),
        ],
        [exprNode(site.said)],
      ),
      element(
        "Button",
        [
          staticProp("type", "button"),
          staticProp("variant", "outline"),
          staticProp("size", "sm"),
          eventProp("click", site.again),
        ],
        [text(site.label)],
      ),
    ],
  );

const pageHeading = (title: string): ElementNode =>
  element("h1", [staticProp("className", "text-2xl font-semibold tracking-tight")], [text(title)]);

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
              [staticProp("type", "button"), eventProp("click", create.handler)],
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
            [
              staticProp("type", "button"),
              staticProp("variant", "outline"),
              eventProp("click", exported.handler),
            ],
            [text(exported.label)],
          ),
        ]),
    ...(taken === undefined ? [] : importButton(taken)),
  ];

  return element(
    "div",
    [staticProp("className", "flex flex-col gap-4")],
    [
      element(
        "div",
        // Wrapped where the heading and its buttons do not fit side by side.
        // A shadcn button neither shrinks nor breaks its word, so a row of
        // Export, Import and New that cannot wrap is wider than a phone, and
        // pushes the page sideways. At a desk's width nothing wraps.
        [staticProp("className", "flex flex-wrap items-center justify-between gap-4")],
        [
          // Under another record's page, whose own heading is the `h1`: a level
          // further in, and smaller than it.
          held === undefined
            ? pageHeading(title)
            : when(
                held,
                element(
                  "h2",
                  [staticProp("className", "text-xl font-semibold tracking-tight")],
                  [text(title)],
                ),
                pageHeading(title),
              ),
          // The files beside the new record, and quieter: they change nothing.
          // One group, so that the heading keeps the other side of the row to
          // itself.
          ...(files.length === 0
            ? creating
            : [
                element(
                  "div",
                  [staticProp("className", "flex flex-wrap items-center gap-2")],
                  [...files, ...creating],
                ),
              ]),
        ],
      ),
      ...(filters === undefined
        ? []
        : [
            filters.shown === undefined
              ? filterBar(id, filters)
              : when(filters.shown, filterBar(id, filters)),
          ]),
      problemBanner(problem, reload),
      ...(taken === undefined ? [] : [importOutcome(taken)]),
      ...(news === undefined ? [] : [newsLine(news)]),
      records,
      element(
        "div",
        [staticProp("className", "flex items-center justify-end gap-2")],
        [
          // A status, so that a screen reader is told where a new page starts
          // without the table being read to it again.
          element(
            "p",
            [
              staticProp("className", "text-muted-foreground text-sm"),
              staticProp("role", "status"),
            ],
            [exprNode(pager.range)],
          ),
          pageButton("Previous", pager.previous),
          pageButton("Next", pager.next),
        ],
      ),
      ...(viewer === undefined
        ? []
        : [
            element(
              "Dialog",
              [exprProp("open", viewer.open), onShut(viewer.close)],
              [
                element(
                  "DialogContent",
                  [
                    // A record can be taller than the window, and a dialog
                    // does not scroll unless it is told to.
                    staticProp("className", "max-h-[calc(100dvh-2rem)] overflow-y-auto"),
                    // Said out loud that there is no description, which is
                    // otherwise taken for one that was forgotten.
                    exprProp("aria-describedby", undefinedExpr),
                  ],
                  [
                    element("DialogHeader", [], [element("DialogTitle", [], [text(viewer.title)])]),
                    viewer.body,
                    // No button to shut it: the kit's dialog draws its own in
                    // the corner, named "Close", and a second of that name
                    // would be two things called the same to a screen reader.
                    ...(viewer.edit === undefined
                      ? []
                      : [
                          when(
                            isDefined(viewer.edit),
                            element(
                              "DialogFooter",
                              [],
                              [
                                element(
                                  "Button",
                                  [
                                    staticProp("type", "button"),
                                    staticProp("variant", "outline"),
                                    eventProp("click", viewer.edit),
                                  ],
                                  [text("Edit")],
                                ),
                              ],
                            ),
                          ),
                        ]),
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
              [exprProp("open", editor.open), onShut(editor.close)],
              [
                element(
                  "DialogContent",
                  [
                    // A form can be taller than the window, and a dialog does
                    // not scroll unless it is told to. As much room at the
                    // top and the bottom as the kit leaves at the sides, so
                    // that a form of ordinary length needs no scrolling.
                    staticProp(
                      "className",
                      `max-h-[calc(100dvh-2rem)] overflow-y-auto${EDITOR_WIDTH[editor.columns ?? 1]}`,
                    ),
                    FOCUS_THE_DIALOG,
                    // Said out loud that there is no description, which is
                    // otherwise taken for one that was forgotten.
                    exprProp("aria-describedby", undefinedExpr),
                  ],
                  [
                    element(
                      "DialogHeader",
                      [],
                      [element("DialogTitle", [], [exprNode(editor.title)])],
                    ),
                    editor.form,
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
              [exprProp("open", removal.open), onShut(removal.cancel)],
              [
                element(
                  "DialogContent",
                  [],
                  [
                    element(
                      "DialogHeader",
                      [],
                      [
                        element("DialogTitle", [], [text(removal.title)]),
                        element("DialogDescription", [], [text(removal.warning)]),
                      ],
                    ),
                    element(
                      "DialogFooter",
                      [],
                      [
                        element(
                          "Button",
                          [
                            staticProp("type", "button"),
                            staticProp("variant", "outline"),
                            eventProp("click", removal.cancel),
                          ],
                          [text("Cancel")],
                        ),
                        element(
                          "Button",
                          [
                            staticProp("type", "button"),
                            staticProp("variant", "destructive"),
                            eventProp("click", removal.confirm),
                          ],
                          [text("Remove")],
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ]),
    ],
  );
};

/** What one record of a stream says is in: a line round it, and no wider than leaves a side free. */
const SAID_IN = "flex max-w-[85%] min-w-0 flex-col gap-1 rounded-md border px-3 py-2";

/**
 * The records under another as a stream. The box is as tall as it needs up to most of a
 * window, and scrolled from there. The browser's scroll anchoring is off in it: the hook
 * keeps the place of whoever is reading, and a browser that kept it as well would move
 * them twice.
 */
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
  element(
    "div",
    [staticProp("className", "flex flex-col gap-4")],
    [
      element(
        "h2",
        [staticProp("className", "text-xl font-semibold tracking-tight")],
        [text(title)],
      ),
      when(
        isDefined(standing.said),
        element(
          "Alert",
          [staticProp("role", "status")],
          [
            element(
              "AlertDescription",
              [],
              [
                element("p", [], [exprNode(standing.said)]),
                when(
                  isDefined(standing.again),
                  element(
                    "Button",
                    [
                      staticProp("type", "button"),
                      staticProp("variant", "outline"),
                      staticProp("size", "sm"),
                      IN_ALERT,
                      eventProp("click", standing.again),
                    ],
                    [text(standing.label)],
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
      problemBanner(problem, reload),
      when(
        isDefined(earlier.handler),
        element(
          "Button",
          [
            staticProp("type", "button"),
            staticProp("variant", "outline"),
            staticProp("size", "sm"),
            staticProp("className", "self-center"),
            eventProp("click", earlier.handler),
          ],
          [exprNode(earlier.label)],
        ),
      ),
      element(
        "div",
        [
          staticProp(
            "className",
            "max-h-[60vh] overflow-y-auto rounded-md border p-4 [overflow-anchor:none]",
          ),
          staticProp("role", "log"),
          staticProp("aria-label", title),
          exprProp("aria-busy", log.busy),
          // It scrolls, so the keyboard has to be able to come to it.
          staticProp("tabIndex", 0),
          exprProp("ref", log.box),
          eventProp("scroll", log.scrolled),
        ],
        [
          when(loading.shown, quiet(loading.label)),
          when(empty.shown, quiet(empty.words)),
          element(
            "ul",
            [staticProp("className", "flex flex-col gap-3")],
            [
              {
                kind: "each",
                items: records,
                item: record,
                key,
                body: element(
                  "li",
                  [
                    mine === undefined
                      ? staticProp("className", "flex flex-col items-start gap-1")
                      : exprProp(
                          "className",
                          cond(
                            mine,
                            lit("flex flex-col items-end gap-1"),
                            lit("flex flex-col items-start gap-1"),
                          ),
                        ),
                  ],
                  [
                    element(
                      "p",
                      [staticProp("className", "text-muted-foreground text-xs")],
                      [
                        ...(who === undefined ? [] : [exprNode(who), exprNode(lit(" \u00b7 "))]),
                        element(
                          "time",
                          [exprProp("dateTime", made.stored)],
                          [exprNode(made.shown)],
                        ),
                      ],
                    ),
                    ...(lead === undefined && body === undefined
                      ? []
                      : [
                          element(
                            "div",
                            [
                              mine === undefined
                                ? staticProp("className", SAID_IN)
                                : exprProp(
                                    "className",
                                    cond(mine, lit(`${SAID_IN} border-primary`), lit(SAID_IN)),
                                  ),
                            ],
                            [
                              ...(lead === undefined
                                ? []
                                : [lead].map(({ text: words, present }) => {
                                    const drawn = element(
                                      "p",
                                      [
                                        staticProp(
                                          "className",
                                          "text-sm whitespace-pre-wrap break-words",
                                        ),
                                      ],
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
                "div",
                [
                  staticProp("role", "group"),
                  staticProp("aria-label", maker.label),
                  exprProp("ref", maker.box),
                ],
                [maker.body],
              ),
            ),
          ]),
    ],
  );

export const shadcnAdapter = (options: ShadcnOptions = { ui: DEFAULT_UI_ALIAS }): UiAdapter => ({
  imports: importsFor(options.ui),
  controlNames,
  controls: (kinds, state) => kinds.map((kind) => CONTROLS[kind](state)),
  control: controlSite,
  pickNames,
  picks: (kinds, state) => kinds.map((kind) => PICKS[kind](state)),
  pickShared: [PICK_SHARED, PICK_ANCHOR],
  pick: pickSite,
  listPick,
  pointed,
  section,
  formSection,
  list,
  variantSetup: labelling,
  variants,
  form,
  unbound,
  table,
  details,
  listPage,
  stream,
  detailsPage,
});
