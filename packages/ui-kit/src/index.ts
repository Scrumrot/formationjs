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

import { USE_PICK } from "./pick.js";

export { PICK_IMPORTS, PICK_SAYS, PICK_SHARED, PICK_WAIT, USE_PICK } from "./pick.js";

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

/** The type, exported by the picks' shared code, that says where a pick's records come from. */
export const PICK_FROM = "PickFrom";

/**
 * The props a pick declares: a control's, with where to pick from in place of
 * what to type. `from` is a `PickFrom` of the key's own type; `clearable`
 * lets the field be emptied, for one the schema lets be left out or null;
 * `noun` is what one record is called mid-sentence, for what is said when
 * none matches.
 */
export const pickProps = (kind: PickKind, state: StateBinding): readonly PropDecl[] => [
  pathProp(state.hooks[kind].pathType),
  labelProp,
  {
    name: "from",
    type: `${PICK_FROM}<${kind === "number" ? "number" : "string"}>`,
    uses: [PICK_FROM],
    optional: false,
  },
  {
    name: "noun",
    type: "string",
    optional: true,
    defaultValue: lit("record"),
    doc: 'One of the records, as it is said mid-sentence: "No patient found."',
  },
  descriptionProp,
  requiredProp,
  {
    name: "clearable",
    type: "boolean",
    optional: true,
    defaultValue: lit(false),
    doc: "Let the field be emptied, for one the schema lets stay unset.",
  },
];

/**
 * The name a pick's handle is bound to: what `usePick` answers (see
 * `PICK_SHARED`), which the markup of either kit is drawn from.
 */
export const PICK = "pick";

export const pick = ref(PICK);

/**
 * What the pick over a list is handed in place of a path in a form: the control's
 * handle, as the page holds it. The page asks for nothing until its controls are
 * applied, so there is no leaving one to tell anybody of.
 */
export const LIST_HELD = ref("held");

export const listPickProps: readonly PropDecl[] = [
  labelProp,
  {
    name: "held",
    type: "Readonly<{ value: string; setValue: (value: string) => void; error?: string | undefined }>",
    optional: false,
    doc: "What the control holds, the key as text, and what makes it hold another.",
  },
  {
    name: "from",
    type: `${PICK_FROM}<string | number>`,
    uses: [PICK_FROM],
    optional: false,
  },
  {
    name: "noun",
    type: "string",
    optional: false,
    doc: 'One of the records, as it is said mid-sentence: "No patient found."',
  },
];

export const listPickSetup: ComponentIR["setup"] = [
  {
    name: PICK,
    init: call(ref(USE_PICK), [
      ref("from"),
      member(LIST_HELD, "value"),
      member(LIST_HELD, "setValue"),
      ref("noun"),
    ]),
  },
];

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
    name: PICK,
    init: call(ref(USE_PICK), [
      ref("from"),
      member(field, "value"),
      member(field, "setValue"),
      ref("noun"),
    ]),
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

/** One use of a bound pick: `<TextPickControl path="customerId" label="Customer" from={choices.customerId} noun="customer" />`. */
export const pickSite = (site: PickSite): ElementNode =>
  element(pickNames[site.kind], [
    exprProp("path", site.path),
    staticProp("label", site.field.label),
    exprProp("from", site.from),
    staticProp("noun", site.noun),
    ...(site.field.description === undefined
      ? []
      : [staticProp("description", site.field.description)]),
    ...(mustBeFilled(site.field) ? [staticProp("required")] : []),
    ...(site.clearable ? [staticProp("clearable")] : []),
  ]);

/** A note where a field has no control, so the gap is in the file and not only on stderr. */
export const unbound: UiAdapter["unbound"] = ({ field: node, reason }) =>
  comment(
    // "Held by the form", and not "in the store": only one of the four state
    // libraries writes a store, and the note is the same under all of them.
    `TODO(formation): "${node.path.join(".")}" has no control: ${reason}. Its value is still held by the form.`,
  );
