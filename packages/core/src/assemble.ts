import type { PickKind, StateBinding, UiAdapter } from "./adapters.js";
import { pickKinds } from "./adapters.js";
import type { AlternativeField, ControlKind, ListField, VariantField } from "./bindings.js";
import {
  alternativeFieldOf,
  collectBindings,
  controlKindOf,
  controlKinds,
  isListField,
  pathTypeText,
  rowField,
  variantFieldOf,
} from "./bindings.js";
import { isIdentifier, pascalCase, splitWords } from "./casing.js";
import type { ComponentIR, ComponentModule, ElementNode, Expr, ImportMap } from "./component-ir.js";
import {
  call,
  element,
  exprProp,
  isDefined,
  lit,
  member,
  object,
  pathExpr,
  ref,
  when,
} from "./component-ir.js";
import type { Diagnostic } from "./diagnostics.js";
import type { FieldNode, FormIR } from "./form-ir.js";
import { INDEX_SEGMENT } from "./form-ir.js";
import type { FormLayout } from "./layout.js";
import { laidOut } from "./layout.js";

/**
 * FormIR + a state binding + a UI adapter → ComponentIR.
 *
 * This walk owns the *structure* — which fields nest in which sections, which
 * arrays become list components, what path each control binds — and asks the UI
 * adapter only "what do you draw here". That is the same split formstand-cli's
 * `Backend` record made, and it is why adding a UI kit means writing leaves and
 * chrome rather than re-deciding how nested arrays work.
 */

export type AssembledForm = Readonly<{
  /** Name of the root component, and of the file that holds it. */
  componentName: string;
  modules: readonly ComponentModule[];
  /** Every identifier any module may reference, and where it comes from. */
  imports: ImportMap;
  diagnostics: readonly Diagnostic[];
}>;

/** A property's name as a type writes it: bare where it can be. */
const objectKey = (name: string): string => (isIdentifier(name) ? name : JSON.stringify(name));

/** File holding the bound controls, relative to the form folder. */
export const CONTROLS_MODULE = "controls";

// Names bound inside a list component. Fixed, because every list component has
// the same shape: a `path` prop, the `list` handle, and `index` per row.
const PATH_PROP = "path";
const LIST_HANDLE = "list";
const ROW_INDEX = "index";
const VARIANT_HANDLE = "variant";

type PathParts = readonly (string | Expr)[];

type Rendered = Readonly<{
  node: ElementNode;
  /** List and variant components this subtree needs defined, innermost first. */
  components: readonly ComponentIR[];
  diagnostics: readonly Diagnostic[];
}>;

type Context = Readonly<{
  ui: UiAdapter;
  state: StateBinding;
  /**
   * Component name for each list and each union, keyed by what it is and its
   * path pattern (see `nameKey`), assigned up front so names are unique
   * across the whole form.
   */
  componentNames: ReadonlyMap<string, string>;
}>;

type Named = "List" | "Variants";

/**
 * A path alone does not say which component is meant: a word-or-list union
 * has a picker and a list at the one path.
 */
const nameKey = (path: readonly string[], named: Named): string => `${named} ${path.join(".")}`;

const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

const gather = (
  rendered: readonly Rendered[],
): Readonly<{
  nodes: readonly ElementNode[];
  components: readonly ComponentIR[];
  diagnostics: readonly Diagnostic[];
}> => ({
  nodes: rendered.map((entry) => entry.node),
  components: rendered.flatMap((entry) => entry.components),
  diagnostics: rendered.flatMap((entry) => entry.diagnostics),
});

const unboundReason = (field: FieldNode): Readonly<{ reason: string; report: boolean }> => {
  switch (field.shape.kind) {
    case "unsupported":
      // Ingest already raised a diagnostic for this node; a second one here
      // would read as two problems when there is one.
      return { reason: field.shape.reason, report: false };
    case "union":
      // Only a union `variantFieldOf` and `alternativeFieldOf` both turned
      // down reaches here.
      return {
        reason:
          "the union's branches are not told apart by one property with a distinct fixed value each, and are not a set of options beside one list, so there is nothing to choose a branch by",
        report: true,
      };
    case "file":
      return { reason: "file inputs are not generated yet", report: true };
    // The remaining kinds all bind something, so they never reach here. Listed
    // rather than defaulted so a new FieldShape has to be placed deliberately.
    case "string":
    case "number":
    case "boolean":
    case "enum":
    case "date":
    case "array":
    case "object":
      return { reason: `"${field.shape.kind}" was left unbound`, report: true };
  }
};

const renderUnbound = (field: FieldNode, context: Context): Rendered => {
  const { reason, report } = unboundReason(field);

  return {
    node: context.ui.unbound({ field, reason }),
    components: [],
    diagnostics: report
      ? [
          {
            severity: "warning",
            code: "emit/capability-unsupported",
            message: `No control was generated: ${reason}. Its value is still held by the form; bind it by hand.`,
            path: field.path,
          },
        ]
      : [],
  };
};

/**
 * One row's contents. An object row contributes its fields directly (the row
 * itself is the visual group, so a section heading per row would be noise);
 * any other row — a list of strings, a list of lists — is a single field.
 */
const renderRow = (list: ListField, context: Context): ReturnType<typeof gather> => {
  const row = rowField(list);
  const parts: PathParts = [ref(PATH_PROP), ref(ROW_INDEX)];

  return gather(
    row.shape.kind === "object"
      ? row.shape.fields.map((child) => renderField(child, [...parts, lastSegment(child)], context))
      : [renderField(row, parts, context)],
  );
};

const renderList = (list: ListField, parts: PathParts, context: Context): Rendered => {
  const name = context.componentNames.get(nameKey(list.path, "List")) ?? "List";
  const row = renderRow(list, context);
  // Every list is its own component, even a top-level one. Rows need the list
  // hook, a nested list needs it once per parent row, and hooks cannot run
  // inside a `.map` — so the component boundary is not optional for the nested
  // case, and using it everywhere keeps one shape instead of two.
  const component: ComponentIR = {
    name,
    props: [{ name: PATH_PROP, type: pathTypeText(list.path), optional: false }],
    setup: [{ name: LIST_HANDLE, init: call(ref(context.state.list.name), [ref(PATH_PROP)]) }],
    root: context.ui.list({
      field: list,
      rowLabel: rowField(list).label,
      handle: ref(LIST_HANDLE),
      index: ROW_INDEX,
      row: row.nodes,
    }),
  };

  return {
    node: element(name, [exprProp(PATH_PROP, pathExpr(parts))]),
    // Inner lists first, so each component is defined above the one that uses it.
    components: [...row.components, component],
    diagnostics: row.diagnostics,
  };
};

/** The form's prop for the values of the fields it draws no control for. */
const GIVEN = "given";

/** The form's prop for whether it is blank each time it is drawn or given something else. */
const STARTS_AGAIN = "startsAgain";

/** The form's prop for what each field that points at a record may be picked from. */
const CHOICES = "choices";

/**
 * The kind of pick a field is drawn with where it is handed what to pick
 * from, or `undefined` for a field that is never picked. One that points at
 * another record and is a record's own, top-level: only those can point
 * (a nested one is refused by whoever reads the schema as a resource), and
 * a form drawn from a schema alone draws one inside a group as it is.
 */
const pickKindOf = (field: FieldNode): PickKind | undefined =>
  field.references === undefined || field.path.length !== 1
    ? undefined
    : field.shape.kind === "number"
      ? "number"
      : field.shape.kind === "string" && field.shape.format !== "password"
        ? "text"
        : undefined;

/**
 * One of the records a field points at, as it is said mid-sentence: the
 * resource's name in words, small ("purchase order"). A field that points at
 * nothing it names is never picked, and is said of as a record.
 */
const nounOf = (field: FieldNode): string => {
  const words = splitWords(field.references?.resource ?? "");

  return words.length === 0 ? "record" : words.map((word) => word.toLowerCase()).join(" ");
};

/**
 * The type a pick's records are handed by, which the picks' shared code
 * exports from the controls module (`UiAdapter.pickShared`) and the form's
 * own file imports from there.
 */
const PICK_FROM = "PickFrom";

/**
 * What is said of a choice one of whose options is the empty text
 * (`"enum": ["", "v1"]`). A control holds nothing chosen as the empty text,
 * in every kit, so that option and no choice at all look the same: picked, it
 * is stored and sent as itself, and the control shows nothing picked. Said
 * and not refused, because the form is whole and the schema may not be the
 * author's to change; and said here and not where a schema is read, because
 * it is the form's fault and nothing else's (the table and the routes take
 * the option as any other).
 */
const blankOption = (field: FieldNode): readonly Diagnostic[] =>
  field.shape.kind === "enum" && field.shape.options.some((option) => option.value === "")
    ? [
        {
          severity: "warning",
          code: "emit/blank-option",
          message:
            'One of its options is the empty text (""), which is also how the control holds nothing chosen. Picked, it is stored and sent, and the control shows nothing picked. Give the option a value of its own ("none", say) if somebody is to choose it.',
          path: field.path,
        },
      ]
    : [];

const renderField = (field: FieldNode, parts: PathParts, context: Context): Rendered => {
  const kind = controlKindOf(field.shape);

  if (kind !== undefined) {
    const control = context.ui.control({ kind, field, path: pathExpr(parts) });
    const pick = pickKindOf(field);
    const offered = member(ref(CHOICES), lastSegment(field));

    return {
      // Picked from what the form was handed for it, and typed as it always
      // was where it was handed nothing: the key is the one thing that can be
      // said of a record nobody can list or search.
      node:
        pick === undefined
          ? control
          : when(
              isDefined(offered),
              context.ui.pick({
                kind: pick,
                field,
                path: pathExpr(parts),
                from: offered,
                clearable: field.optional || field.nullable,
                noun: nounOf(field),
              }),
              control,
            ),
      components: [],
      diagnostics: blankOption(field),
    };
  }

  if (field.shape.kind === "object") {
    const { nodes, components, diagnostics } = gather(
      field.shape.fields.map((child) =>
        renderField(child, [...parts, lastSegment(child)], context),
      ),
    );

    return { node: context.ui.section({ field, children: nodes }), components, diagnostics };
  }

  if (isListField(field)) return renderList(field, parts, context);

  const variantField = variantFieldOf(field);

  if (variantField !== undefined) return renderVariants(variantField, parts, context);

  const alternative = alternativeFieldOf(field);

  return alternative === undefined
    ? renderUnbound(field, context)
    : renderAlternative(alternative, parts, context);
};

const renderVariants = (
  variantField: VariantField,
  parts: PathParts,
  context: Context,
): Rendered => {
  const { field, variants } = variantField;
  const name = context.componentNames.get(nameKey(field.path, "Variants")) ?? "Variants";
  const branches = variants.map((variant) => ({
    variant,
    rendered: gather(
      variant.fields.map((child) =>
        renderField(child, [ref(PATH_PROP), lastSegment(child)], context),
      ),
    ),
  }));
  // Its own component for the same reason a list is: the variant hook has to
  // run once per union, and a union can sit inside a list row.
  const component: ComponentIR = {
    name,
    props: [{ name: PATH_PROP, type: pathTypeText(field.path), optional: false }],
    setup: [
      { name: VARIANT_HANDLE, init: call(ref(context.state.variant.name), [ref(PATH_PROP)]) },
      ...context.ui.variantSetup,
    ],
    root: context.ui.variants({
      field,
      handle: ref(VARIANT_HANDLE),
      branches: branches.map(({ variant, rendered }) => ({
        tag: variant.tag,
        label: variant.label,
        children: rendered.nodes,
      })),
    }),
  };

  return {
    node: element(name, [exprProp(PATH_PROP, pathExpr(parts))]),
    components: [...branches.flatMap((branch) => branch.rendered.components), component],
    diagnostics: branches.flatMap((branch) => branch.rendered.diagnostics),
  };
};

/**
 * A word or a list, drawn with the picker a discriminated union has: a branch
 * for each word, which is nothing but its option, and one for the list, which
 * is the list's own component at the path the picker is at.
 */
const renderAlternative = (
  alternative: AlternativeField,
  parts: PathParts,
  context: Context,
): Rendered => {
  const { field, words, list, listTag, listLabel } = alternative;
  const name = context.componentNames.get(nameKey(field.path, "Variants")) ?? "Variants";
  const rows = renderList(list, [ref(PATH_PROP)], context);
  // Its own component for the reason a discriminated union has one: the hook
  // runs once per union, and a union can sit inside a list row.
  const component: ComponentIR = {
    name,
    props: [{ name: PATH_PROP, type: pathTypeText(field.path), optional: false }],
    setup: [
      { name: VARIANT_HANDLE, init: call(ref(context.state.variant.name), [ref(PATH_PROP)]) },
      ...context.ui.variantSetup,
    ],
    root: context.ui.variants({
      field,
      handle: ref(VARIANT_HANDLE),
      branches: [
        ...words.map((word) => ({ tag: word.value, label: word.label, children: [] })),
        { tag: listTag, label: listLabel, children: [rows.node] },
      ],
    }),
  };

  return {
    node: element(name, [exprProp(PATH_PROP, pathExpr(parts))]),
    components: [...rows.components, component],
    diagnostics: rows.diagnostics,
  };
};

/**
 * `ProfileContactsList`, `ProfileTeamsMembersList`, `ProfilePaymentVariants`.
 * Two paths can PascalCase to the same name (`a_b` and `aB`), so later
 * collisions take a numeric suffix rather than silently shadowing an earlier
 * component.
 */
const nameComponents = (
  formName: string,
  entries: readonly Readonly<{ path: readonly string[]; suffix: Named }>[],
): ReadonlyMap<string, string> =>
  entries.reduce<ReadonlyMap<string, string>>((names, entry) => {
    const base = `${formName}${entry.path
      .filter((segment) => segment !== INDEX_SEGMENT)
      .map(pascalCase)
      .join("")}${entry.suffix}`;
    const taken = new Set(names.values());
    // For as long as it takes: names in a script with no capitals come to
    // nothing in PascalCase, so a form can have any number of one name.
    const free = (count: number): string =>
      taken.has(`${base}${count}`) ? free(count + 1) : `${base}${count}`;

    return new Map([
      ...names,
      [nameKey(entry.path, entry.suffix), taken.has(base) ? free(2) : base],
    ]);
  }, new Map());

/**
 * The form's fields as its layout places them: each section's in the kit's
 * grid under the section's title, and the fields no section names after
 * them. Every field is still drawn exactly once, by the walk that draws it
 * with no layout: a layout moves a field and changes nothing inside one.
 *
 * A section with no title and one column is not handed to the kit. Its
 * fields go where the form's own would, so a layout that says nothing (no
 * sections, or one plain one) is the form with no layout, to the byte.
 */
const laidOutBody = (
  form: FormIR,
  layout: FormLayout,
  context: Context,
): ReturnType<typeof gather> => {
  const sections = laidOut(form.fields, layout).sections.map((section) => ({
    section,
    cells: section.cells.map((cell) => ({
      rendered: renderField(cell.field, [lastSegment(cell.field)], context),
      wide: cell.wide,
    })),
  }));
  const rendered = sections.flatMap(({ cells }) => cells.map((cell) => cell.rendered));

  return {
    nodes: sections.flatMap(({ section, cells }) =>
      section.title === undefined && section.columns === 1
        ? cells.map((cell) => cell.rendered.node)
        : [
            context.ui.formSection({
              ...(section.title === undefined ? {} : { title: section.title }),
              columns: section.columns,
              cells: cells.map((cell) => ({ node: cell.rendered.node, wide: cell.wide })),
            }),
          ],
    ),
    components: rendered.flatMap((entry) => entry.components),
    diagnostics: rendered.flatMap((entry) => entry.diagnostics),
  };
};

/**
 * `layout`, where given, says which sections the form's top-level fields
 * are drawn in (see `laidOut`). Left out, they are drawn one under another
 * in the schema's order, as they always were.
 */
export const assembleForm = (
  form: FormIR,
  state: StateBinding,
  ui: UiAdapter,
  layout?: FormLayout,
): AssembledForm => {
  const bindings = collectBindings(form.fields);
  const componentName = `${form.name}Form`;
  const context: Context = {
    ui,
    state,
    componentNames: nameComponents(form.name, [
      ...bindings.lists.map((list) => ({ path: list.path, suffix: "List" as const })),
      ...[...bindings.variants, ...bindings.alternatives].map((entry) => ({
        path: entry.field.path,
        suffix: "Variants" as const,
      })),
    ]),
  };

  // Controls are emitted only for kinds in use: an unused bound control would
  // import a hook the state module never exported.
  const used = new Set<ControlKind>(bindings.controls.map((control) => control.kind));
  const usedKinds = controlKinds.filter((kind) => used.has(kind));
  // The fields that are picked where the form is handed what to pick from.
  const picked = form.fields.flatMap((field) => {
    const kind = pickKindOf(field);

    return kind === undefined ? [] : [{ field, kind }];
  });
  const usedPicks = pickKinds.filter((kind) => picked.some((entry) => entry.kind === kind));

  const body =
    layout === undefined
      ? gather(form.fields.map((field) => renderField(field, [lastSegment(field)], context)))
      : laidOutBody(form, layout, context);

  const root: ComponentIR = {
    name: componentName,
    ...(form.description === undefined ? {} : { doc: form.description }),
    props: [
      {
        name: "onSubmit",
        type: `(data: ${state.dataType}, still: () => boolean) => ${state.outcomeType} | Promise<${state.outcomeType}>`,
        uses: [state.dataType, state.outcomeType],
        optional: false,
        doc: "Called with the parsed, validated values. A returned promise keeps the form submitting. Answer with a server's issues (`{ path, message }`, as a generated client's `invalid` reply carries them) and each is shown beside the field at its path. `still` answers whether the form still holds what was sent: ask it before emptying the form after a save, since somebody may have typed on, or the form may be on something else by then.",
      },
      // Required, and not optional with a blank: a form drawn without them
      // would be one nobody could submit, with nothing on it to fill in.
      ...(state.given === undefined
        ? []
        : [
            {
              name: GIVEN,
              type: state.given.type,
              uses: [state.given.type],
              optional: false,
              doc: "The values of the fields this form draws no control for, which whoever draws it knows. They are checked and sent with what is typed. What is wrong with one is shown as the form's own error, under the field's label. Given others while it is on screen, the form keeps what was typed and sends it with those (see `startsAgain`).",
            },
            {
              name: STARTS_AGAIN,
              type: "boolean",
              optional: true,
              defaultValue: lit(false),
              doc: "Whether the form is blank each time it is drawn, and each time `given` comes to hold something else: for a screen that draws one form for one thread after another. What was typed is then gone. Left out, nothing typed is ever taken away: it stays through a change of `given`, and is still there when the form is drawn again, until `reset` is called.",
            },
          ]),
      { name: "submitLabel", type: "string", optional: true, defaultValue: lit("Submit") },
      {
        name: "onCancel",
        // `| undefined` spelled out, as a table's callbacks are: whoever hands
        // this on from a prop of its own has `undefined` to hand on, which
        // `exactOptionalPropertyTypes` would refuse an optional prop alone.
        type: "(() => void) | undefined",
        optional: true,
        doc: "Given, a Cancel button is drawn beside the submit one and calls this. For a form in a dialog, where it is what closes the dialog. It does not reset the form: whoever opens it next says what it opens on.",
      },
      ...(picked.length === 0
        ? []
        : [
            {
              name: CHOICES,
              type: `Readonly<{ ${picked
                .map(
                  ({ field, kind }) =>
                    `${objectKey(lastSegment(field))}?: ${PICK_FROM}<${kind === "number" ? "number" : "string"}> | undefined`,
                )
                .join("; ")} }>`,
              uses: [PICK_FROM],
              optional: true,
              defaultValue: object({}),
              doc: 'For each field whose value is another record\'s key: where the records it may point at come from. `{ kind: "known", choices }` is every one there is, each `{ value, label }` with the key as `value`, and what is typed narrows them here. `{ kind: "asked", ask, labelOf }` is too many to hand over: what is typed is asked of `ask` once it has stood a moment, and `labelOf` says what a key no answer listed is called. Given, the field is a combobox, which can be emptied where the field may be left empty, and the record it holds stays even when it is not among them. Left out, the key is typed. Hand every record there is as `known` or none of them: a list that leaves some out would be read as all there are.',
            },
          ]),
    ],
    setup: [
      {
        name: "form",
        init: call(
          ref(state.form),
          state.given === undefined ? [] : [ref(GIVEN), ref(STARTS_AGAIN)],
        ),
      },
    ],
    root: ui.form({
      handle: ref("form"),
      onSubmit: ref("onSubmit"),
      submitLabel: ref("submitLabel"),
      onCancel: ref("onCancel"),
      children: body.nodes,
    }),
  };

  const controlImports: ImportMap = Object.fromEntries([
    ...[
      ...usedKinds.map((kind) => ui.controlNames[kind]),
      ...usedPicks.map((kind) => ui.pickNames[kind]),
    ].map((name) => [name, { from: `./${CONTROLS_MODULE}`, typeOnly: false }]),
    ...(usedPicks.length > 0
      ? [[PICK_FROM, { from: `./${CONTROLS_MODULE}`, typeOnly: true }]]
      : []),
  ]);

  return {
    componentName,
    modules: [
      ...(usedKinds.length > 0
        ? [
            {
              name: CONTROLS_MODULE,
              // Only where something is picked: a form with no pick has no
              // hook for one to call, and no type nobody reads.
              ...(usedPicks.length > 0 ? { preamble: ui.pickShared } : {}),
              components: [...ui.controls(usedKinds, state), ...ui.picks(usedPicks, state)],
            },
          ]
        : []),
      { name: componentName, components: [...body.components, root] },
    ],
    imports: { ...ui.imports, ...state.imports, ...controlImports },
    diagnostics: body.diagnostics,
  };
};
