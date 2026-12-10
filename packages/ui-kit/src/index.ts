import type {
  ComponentIR,
  ControlKind,
  ControlSite,
  ElementNode,
  Expr,
  FieldNode,
  PropBinding,
  PropDecl,
  StateBinding,
  UiAdapter,
} from "@formationjs/core";
import {
  array,
  call,
  comment,
  element,
  exprProp,
  lit,
  isProse,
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

/** A note where a field has no control, so the gap is in the file and not only on stderr. */
export const unbound: UiAdapter["unbound"] = ({ field: node, reason }) =>
  comment(
    `TODO(formation): "${node.path.join(".")}" has no control — ${reason}. Its value is still in the store.`,
  );
