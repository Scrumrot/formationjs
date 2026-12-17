import type {
  ComponentIR,
  ControlKind,
  ControlSite,
  ElementNode,
  Expr,
  FieldNode,
  PickKind,
  PickSite,
  PropBinding,
  PropDecl,
  StateBinding,
  UiAdapter,
} from "@formationjs/core";
import {
  array,
  arrow,
  binary,
  call,
  comment,
  cond,
  element,
  exprProp,
  isDefined,
  lit,
  isProse,
  member,
  mustBeFilled,
  object,
  ref,
  staticProp,
} from "@formationjs/core";

/**
 * What every UI adapter emits alike: the bound controls' *interface*.
 *
 * A UI kit decides what a text field looks like. It does not decide that a
 * text control is called `TextControl`, takes `path`, `label` and `multiline`,
 * or that a string capped at 256 characters is prose. Those are facts about the
 * field, and keeping them here means `<TextControl path="email" label="Email"
 * required type="email" />` is the same line whichever kit draws it — so
 * switching kits rewrites `controls.tsx` and the chrome, never the use sites.
 */

export const controlNames: Readonly<Record<ControlKind, string>> = {
  text: "TextControl",
  number: "NumberControl",
  boolean: "BooleanControl",
  choice: "ChoiceControl",
  date: "DateControl",
};

/**
 * What a pick is called for each kind of key it holds. Its own component and
 * not a prop of the control beside it: a form with nothing to pick has a
 * `controls` file with no picks in it, and the control is the one it was.
 */
export const pickNames: Readonly<Record<PickKind, string>> = {
  text: "TextPickControl",
  number: "NumberPickControl",
};

/** Name the field handle is bound to inside every control. */
export const FIELD = "field";

export const field = ref(FIELD);

/** `const field = useXText(path)` — plus the options, for the choice hook. */
export const bind = (hook: string, extra: readonly Expr[] = []): ComponentIR["setup"] => [
  { name: FIELD, init: call(ref(hook), [ref("path"), ...extra]) },
];

// ---- Prop declarations ------------------------------------------------------

const pathProp = (type: string): PropDecl => ({
  name: "path",
  type,
  uses: [type],
  optional: false,
});

const labelProp: PropDecl = { name: "label", type: "string", optional: false };

const descriptionProp: PropDecl = {
  name: "description",
  type: "string",
  optional: true,
  doc: "Helper text under the control. An error replaces it while one is showing.",
};

const requiredProp: PropDecl = {
  name: "required",
  type: "boolean",
  optional: true,
  defaultValue: lit(false),
};

/** The props each kind of control declares, in the order they are destructured. */
export const controlProps: Readonly<
  Record<ControlKind, (state: StateBinding) => readonly PropDecl[]>
> = {
  text: (state) => [
    pathProp(state.hooks.text.pathType),
    labelProp,
    descriptionProp,
    requiredProp,
    { name: "type", type: "string", optional: true, defaultValue: lit("text") },
    { name: "multiline", type: "boolean", optional: true, defaultValue: lit(false) },
  ],
  number: (state) => [
    pathProp(state.hooks.number.pathType),
    labelProp,
    descriptionProp,
    requiredProp,
    {
      name: "inputMode",
      type: `"decimal" | "numeric"`,
      optional: true,
      defaultValue: lit("decimal"),
    },
  ],
  // No `required`: a switch that is off holds a value, never a blank.
  boolean: (state) => [pathProp(state.hooks.boolean.pathType), labelProp, descriptionProp],
  choice: (state) => [
    pathProp(state.hooks.choice.pathType),
    labelProp,
    {
      name: "options",
      type: `readonly ${state.optionType}[]`,
      uses: [state.optionType],
      optional: false,
    },
    descriptionProp,
    requiredProp,
    {
      name: "clearable",
      type: "boolean",
      optional: true,
      defaultValue: lit(false),
      doc: "Offer an empty choice, for a field the schema lets stay unset.",
    },
  ],
  date: (state) => [
    pathProp(state.hooks.date.pathType),
    labelProp,
    descriptionProp,
    requiredProp,
    {
      name: "type",
      type: `"date" | "datetime-local"`,
      optional: true,
      defaultValue: lit("date"),
    },
  ],
};

/**
 * The props a pick declares: a control's, with what to pick from in place of
 * what to type. `choices` is each record there is, its key as `value`;
 * `clearable` offers a blank, for a field the schema lets be left out or null.
 */
export const pickProps = (kind: PickKind, state: StateBinding): readonly PropDecl[] => [
  pathProp(state.hooks[kind].pathType),
  labelProp,
  {
    name: "choices",
    type: "readonly Readonly<{ value: string | number; label: string }>[]",
    optional: false,
  },
  descriptionProp,
  requiredProp,
  {
    name: "clearable",
    type: "boolean",
    optional: true,
    defaultValue: lit(false),
    doc: "Offer an empty choice, for a field the schema lets stay unset.",
  },
];

/**
 * Whether what a pick holds is none of its choices: a key held that is not
 * among them, which is offered all the same, shown as the key, so that a
 * record a form was opened on is not changed by being opened. Bound once, as
 * a `const` beside the field's handle, and read by the markup.
 */
export const HELD_APART = "heldApart";

/**
 * What a pick says is wrong with it: the field's own error, except for one
 * left empty. The form's schema does not know the field is being picked (it
 * is typed wherever nobody hands the form the records), so the error of an
 * empty one is worded for typing: "Enter a valid UUID" under a menu nothing
 * was chosen from. That one is said as an enum left empty is.
 */
export const PICK_SAID = "said";

/** Said of a pick left empty that may not be: the words an enum with nothing chosen gets. */
export const NOTHING_PICKED = "Select an option";

export const pickSetup = (kind: PickKind, state: StateBinding): ComponentIR["setup"] => [
  ...bind(state.hooks[kind].name),
  {
    name: HELD_APART,
    init: binary(
      "&&",
      binary("!==", member(field, "value"), lit("")),
      binary(
        "===",
        call(member(ref("choices"), "some"), [
          arrow(
            ["choice"],
            binary(
              "===",
              call(ref("String"), [member(ref("choice"), "value")]),
              member(field, "value"),
            ),
          ),
        ]),
        lit(false),
      ),
    ),
  },
  {
    name: PICK_SAID,
    init: cond(
      binary(
        "&&",
        isDefined(member(field, "error")),
        binary("===", member(field, "value"), lit("")),
      ),
      lit(NOTHING_PICKED),
      member(field, "error"),
    ),
  },
];

// ---- Use sites --------------------------------------------------------------

const TEXT_TYPES: Readonly<Record<string, string>> = {
  email: "email",
  url: "url",
  password: "password",
  phone: "tel",
  color: "color",
};

/** The props that vary per field, beyond `path` and `label`. */
const siteProps = (kind: ControlKind, node: FieldNode): readonly PropBinding[] => {
  const shape = node.shape;
  const common: readonly PropBinding[] = [
    ...(node.description === undefined ? [] : [staticProp("description", node.description)]),
    // The switch takes no `required`: off is a value, never a blank.
    ...(kind !== "boolean" && mustBeFilled(node) ? [staticProp("required")] : []),
  ];

  switch (shape.kind) {
    case "string": {
      const type = shape.format === undefined ? undefined : TEXT_TYPES[shape.format];
      const multiline = isProse(shape);

      return [
        ...common,
        ...(type === undefined ? [] : [staticProp("type", type)]),
        ...(multiline ? [staticProp("multiline")] : []),
      ];
    }
    case "number":
      return [...common, ...(shape.integer ? [staticProp("inputMode", "numeric")] : [])];
    case "date":
      return [...common, ...(shape.time ? [staticProp("type", "datetime-local")] : [])];
    case "enum":
      return [
        exprProp(
          "options",
          array(
            shape.options.map((option) =>
              object({ value: lit(option.value), label: lit(option.label) }),
            ),
          ),
        ),
        ...common,
        ...(mustBeFilled(node) ? [] : [staticProp("clearable")]),
      ];
    // Booleans carry no extra props; the rest never reach a control site.
    case "boolean":
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return common;
  }
};

/** One use of a bound control: `<TextControl path="email" label="Email" required />`. */
export const controlSite = (site: ControlSite): ElementNode =>
  element(controlNames[site.kind], [
    exprProp("path", site.path),
    staticProp("label", site.field.label),
    ...siteProps(site.kind, site.field),
  ]);

/** One use of a bound pick: `<TextPickControl path="customerId" label="Customer" choices={choices.customerId} />`. */
export const pickSite = (site: PickSite): ElementNode =>
  element(pickNames[site.kind], [
    exprProp("path", site.path),
    staticProp("label", site.field.label),
    exprProp("choices", site.choices),
    ...(site.field.description === undefined
      ? []
      : [staticProp("description", site.field.description)]),
    ...(mustBeFilled(site.field) ? [staticProp("required")] : []),
    ...(site.clearable ? [staticProp("clearable")] : []),
  ]);

/** A note where a field has no control, so the gap is in the file and not only on stderr. */
export const unbound: UiAdapter["unbound"] = ({ field: node, reason }) =>
  comment(
    `TODO(formation): "${node.path.join(".")}" has no control — ${reason}. Its value is still in the store.`,
  );
