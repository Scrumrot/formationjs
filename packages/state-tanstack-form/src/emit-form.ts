import type { FormBindings, StateAdapterInput } from "@formationjs/core";
import { collectBindings } from "@formationjs/core";
import type { Checked, Usage } from "@formationjs/state-kit";
import {
  checkedSchema,
  DATE_HELPERS,
  DICT_TYPE,
  EMPTY_OF,
  FIRST_OF_GIVEN,
  HALF_TYPED,
  HOLD_GIVEN,
  NUMBER_HELPERS,
  PATTERN_OF,
  SAME_VALUES,
  UNLESS_RESET,
  blankRowsTable,
  dateEncodingsTable,
  emptyValuesTable,
  givenHook,
  givenOf,
  givenSection,
  handlesSection,
  pathsSection,
  section,
  submitsSection,
  unionsTable,
  usageOf,
  valuesSection,
  when,
} from "@formationjs/state-kit";

import type { FormNames } from "./names.js";
import { BLANKS } from "./names.js";

/**
 * Emits the form's state module for TanStack Form: one `FormApi` created
 * outside React, validated by the schema, and the contract's hooks as wrappers
 * over `useField`.
 *
 * TanStack Form is close to the contract already. A form is a store, a field
 * subscribes to its own slice of it, and the `FormApi` that `useForm()` builds
 * inside a component can as well be built at module level, so a hook still
 * takes a path and nothing else. Three things had to be met halfway.
 *
 * A row is spelled `lines[0].sku`, where every other state module spells it
 * `lines.0.sku`. TanStack Form reads both, but files a schema error under the
 * bracketed name only, and moves a row's state by that name when a row is
 * removed. So the hooks keep the contract's paths as their interface and
 * translate at the boundary (`nameOf`).
 *
 * A validator runs on change, on blur or on submit, and keeps its verdict
 * under the name of whichever it was. The contract wants one verdict per
 * field: shown once the field has been left, and gone the moment the mistake
 * is fixed. So the schema is registered once, under "change", the hooks ask
 * for that same validation when a field is left, and what is shown is gated
 * on the field having been left or a submit having been tried.
 *
 * And a submit hands over the form's values as they are, not the schema's
 * parsed output. `onSubmit` here parses them, so `onValid` receives what the
 * schema produces (transforms, defaults), as it does under every state library.
 */

/** Which of TanStack Form's exports the module uses, so none is imported unused. */
const libraryImports = (usage: Usage): string => {
  const values = ["FormApi", ...(usage.control ? ["useField"] : []), "useStore"];
  const types = ["AnyFormApi", "StandardSchemaV1"];

  return [...values, ...types.map((name) => `type ${name}`)]
    .sort((a, b) => a.replace("type ", "").localeCompare(b.replace("type ", "")))
    .join(",\n  ");
};

const reactImports = (usage: Usage, given: boolean): string =>
  [
    "useEffect",
    ...(given ? ["useRef"] : []),
    ...(usage.number || usage.list ? ["useState"] : []),
  ].join(", ");

const tablesSection = (bindings: FormBindings, usage: Usage): string =>
  when(
    usage.patterns,
    `${section("Field tables")}
${DICT_TYPE}
${when(usage.empties, emptyValuesTable(bindings, BLANKS))}${when(
      usage.date,
      dateEncodingsTable(bindings),
    )}${when(usage.list, blankRowsTable(bindings, BLANKS))}${when(
      usage.variant,
      unionsTable(bindings, BLANKS, false),
    )}${PATTERN_OF}${when(usage.empties, EMPTY_OF)}${when(usage.number, NUMBER_HELPERS)}${when(
      usage.date,
      DATE_HELPERS,
    )}`,
  );

const formSection = (
  input: StateAdapterInput,
  names: FormNames,
  usage: Usage,
  checked: Checked,
): string => `
${section("Form")}
// What a submit carries from the form hook to \`onSubmit\` below: the caller's
// own handler. TanStack Form passes it through untouched as \`meta\`.
type SubmitMeta = Readonly<{
  onValid: (data: ${names.dataType}) => Promise<void>;
}>;

/**
 * The TanStack Form form. One per module, created at load rather than by
 * \`useForm()\` in a component: it outlives the component, so a form that should
 * start fresh each time it mounts calls \`${names.instance}.reset()\` on mount.
 *
 * This is a \`FormApi\`, the object \`useForm()\` wraps — \`state\`, \`store\`,
 * \`setFieldValue\`, \`reset\`, \`validate\`. For a verdict only the server knows,
 * \`${names.instance}.setErrorMap({ onServer: { fields: { email: "Already registered" } } })\`:
 * it shows at once, and TanStack Form releases it on the next change. For one
 * that belongs to the whole form, \`setErrorMap({ onServer: "Could not save" })\`.
 */
export const ${names.instance} = new FormApi({
  defaultValues: ${names.initialValues},
  validators: {
    // The whole schema, on every change. Registered under one cause on
    // purpose: TanStack Form keeps each cause's verdict separately, so a
    // second copy under "blur" would go on showing an error that a later
    // keystroke had already fixed. The hooks ask for this same validation
    // when a field is left.
    //
    // The cast is deliberate too: a Standard Schema is typed by the schema's
    // input, and the form's working values are looser than that (a blank
    // required number is \`undefined\`) so that validation has a gap to report.
    onChange: ${checked.schema} as unknown as StandardSchemaV1<${names.valuesType}>,
  },
  // Never read: it only gives \`meta\` in \`onSubmit\` its type. The value comes
  // from the form hook, on each submit.
  onSubmitMeta: undefined as unknown as SubmitMeta,
  // TanStack Form hands over the values as they stand. Parsing them here is
  // what makes \`onValid\` receive the schema's output — transforms applied,
  // defaults filled in — and it cannot fail: this runs only after validation.
  onSubmit: async ({ value, meta }) => meta.onValid(${checked.schema}.parse(value)),
});

// Every reset is counted, whoever asks for it: this module, the app, or the
// devtools, which call the form's own. Put in the form and not in a copy of it,
// since a \`FormApi\` reads its state off itself.
const blankOut = ${names.instance}.reset;

${names.instance}.reset = (...to) => {
  ${names.resets}.count += 1;
  blankOut(...to);
};

// TanStack Form types a path against the form's values, and that type cannot
// name a field inside one branch of a union ("payment.last4"). The hooks below
// take this module's own path unions instead and address the same form by
// plain string.
const untyped: AnyFormApi = ${names.instance};
${when(
  usage.list,
  `
// Asked which paths hold arrays, \`AnyFormApi\` answers "none" (it cannot know),
// so its array operations accept no name at all. This is the same form with
// those two spelled out.
const rows = untyped as unknown as Readonly<{
  pushFieldValue: (name: string, row: unknown) => void;
  removeFieldValue: (name: string, index: number) => Promise<void>;
}>;
`,
)}
// TanStack Form's name for a path. It reads "lines.0.sku" as well as
// "lines[0].sku", but files schema errors and shifts a removed row's state
// under the bracketed spelling only, so that is the one used to talk to it.
const nameOf = (path: string): string => path.replace(/\\.(\\d+)(?=\\.|$)/g, "[$1]");

// A schema error arrives as the schema's own issues, an error the app set as
// whatever it set (a string, by this module's convention). Either way the
// first one's text is what a control can show.
const messageOf = (error: unknown): string | undefined => {
  const first: unknown = Array.isArray(error) ? error[0] : error;
  const message =
    typeof first === "object" && first !== null
      ? (first as Readonly<Record<string, unknown>>).message
      : first;

  return typeof message === "string" ? message : undefined;
};
${when(
  usage.reads,
  `
type FieldMeta = Readonly<{
  isBlurred?: boolean;
  errorMap?: Readonly<{ onChange?: unknown; onServer?: unknown }>;
}>;

// A server error shows at once; a validation error waits until the user has
// left the field or tried to submit, so a blank form is not a wall of red.
// "Left", not "touched": TanStack Form calls a field touched from its first
// keystroke, which would judge an email address while it is being typed.
const useError = (path: string): string | undefined =>
  useStore(untyped.store, (state) => {
    // Absent until something has been said about the field.
    const meta = (state.fieldMeta as Readonly<Record<string, FieldMeta | undefined>>)[nameOf(path)];

    return (
      messageOf(meta?.errorMap?.onServer) ??
      (meta?.isBlurred === true || state.submissionAttempts > 0
        ? messageOf(meta?.errorMap?.onChange)
        : undefined)
    );
  });
`,
)}`;

const hooksSection = (input: StateAdapterInput, names: FormNames, usage: Usage): string => {
  const given = givenHook(input, names, `${names.instance}.reset(${names.initialValues})`);
  const gives = givenOf(input).length > 0;

  return `
${section("Hooks")}
${when(
  usage.control,
  `
// One field's slice of the form. \`useField\` subscribes this component to that
// field alone, so a keystroke re-renders one control.
const useBinding = (path: ${names.pathType}) => {
  const field = useField({ form: untyped, name: nameOf(path) });
  const value: unknown = field.state.value;

  return {
    name: path,
    value,
    error: useError(path),
    change: (next: unknown) => {
      field.handleChange(next);
      // It was said of the value that was sent, and this is another.
      release((about) => about === nameOf(path));
    },
    blur: () => {
      field.handleBlur();
      // The schema is registered under "change" only (see the form above), so
      // a field that is left without ever being edited has to ask for it.
      void untyped.validate("change");
    },
  };
};
`,
)}${when(
    usage.text,
    `
export const ${names.hooks.text.name} = (path: ${names.hooks.text.pathType}): FieldHandle<string> => {
  const { name, value, error, change, blur } = useBinding(path);

  return {
    name,
    value: typeof value === "string" ? value : "",
    error,
    setValue: (text) => change(text === "" ? emptyOf(path, "") : text),
    onBlur: blur,
  };
};
`,
  )}${when(
    usage.number,
    `
export const ${names.hooks.number.name} = (path: ${names.hooks.number.pathType}): FieldHandle<string> => {
  const { name, value, error, change, blur } = useBinding(path);
  // The text as typed, honoured only while the form still holds what it
  // parsed to. Without it "1." would snap back to "1" mid-keystroke and a
  // decimal could never be typed; with it, an outside write (reset, a server
  // value) still wins because the stored value no longer matches.
  const [typed, setTyped] = useState<Readonly<{ text: string; stored: unknown }> | undefined>(
    undefined,
  );

  return {
    name,
    value:
      typed !== undefined && Object.is(typed.stored, value)
        ? typed.text
        : typeof value === "number"
          ? String(value)
          : "",
    error,
    setValue: (text) => {
      const parsed = parseNumber(text);
      // "-" and "1e" are on their way to being numbers: keep the text, leave
      // the stored value alone rather than flashing a "required" error.
      const stored =
        parsed === "unfinished" ? value : parsed === "empty" ? emptyOf(path, undefined) : parsed;

      setTyped({ text, stored });
      // Counted, since the form's values will not show it: a save that is
      // still out is told by it that somebody has typed on.
      if (parsed === "unfinished") ${names.unfinished}.count += 1;
      else change(stored);
    },
    onBlur: () => {
      setTyped(undefined);
      blur();
    },
  };
};
`,
  )}${when(
    usage.boolean,
    `
export const ${names.hooks.boolean.name} = (path: ${names.hooks.boolean.pathType}): FieldHandle<boolean> => {
  const { name, value, error, change, blur } = useBinding(path);

  return { name, value: value === true, error, setValue: change, onBlur: blur };
};
`,
  )}${when(
    usage.choice,
    `
export const ${names.hooks.choice.name} = (
  path: ${names.hooks.choice.pathType},
  options: readonly ${names.optionType}[],
): FieldHandle<string> => {
  const { name, value, error, change, blur } = useBinding(path);

  return {
    name,
    // The control speaks text; the form keeps the option's own value, so a
    // numeric enum stays a number in what gets submitted.
    value: typeof value === "string" || typeof value === "number" ? String(value) : "",
    error,
    setValue: (text) =>
      change(
        options.find((option) => String(option.value) === text)?.value ?? emptyOf(path, undefined),
      ),
    onBlur: blur,
  };
};
`,
  )}${when(
    usage.date,
    `
export const ${names.hooks.date.name} = (path: ${names.hooks.date.pathType}): FieldHandle<string> => {
  const { name, value, error, change, blur } = useBinding(path);
  const encoding = dateEncodings[patternOf(path)] ?? "iso-date";

  return {
    name,
    value: dateToText(value, encoding),
    error,
    setValue: (text) =>
      change(text === "" ? emptyOf(path, undefined) : textToDate(text, encoding)),
    onBlur: blur,
  };
};
`,
  )}${when(
    usage.list,
    `
export const ${names.list.name} = (path: ${names.list.pathType}): ListHandle => {
  const name = nameOf(path);
  // Only the row count: typing in a row must not re-render the list.
  const length = useStore(untyped.store, () => {
    const rows: unknown = untyped.getFieldValue(name);

    return Array.isArray(rows) ? rows.length : 0;
  });
  const error = useError(path);
  // TanStack Form keeps a row's state in step with its position but leaves
  // naming rows to the caller, so a stable key per row is kept here.
  const [keyed, setKeyed] = useState<Readonly<{ ids: readonly string[]; next: number }>>({
    ids: [],
    next: 0,
  });
  // Ids are trusted only while they match the row count. reset() and writes
  // from outside this hook replace rows without telling it; positions stand in.
  const ids =
    keyed.ids.length === length
      ? keyed.ids
      : Array.from({ length }, (_, index) => String(index));

  return {
    ids,
    error,
    append: () => {
      setKeyed({ ids: [...ids, \`row-\${keyed.next}\`], next: keyed.next + 1 });
      rows.pushFieldValue(name, blankRows[patternOf(path)]);
      release((about) => about === name);
    },
    remove: (index) => {
      setKeyed({ ids: ids.filter((_, position) => position !== index), next: keyed.next });
      // TanStack Form's own remove, not a plain write of the shorter list: it
      // moves each later row's state (left, errors) up with the row, so one
      // row's error never lands on its neighbour.
      void rows.removeFieldValue(name, index);
      release((about) => about === name);
    },
  };
};
`,
  )}${when(
    usage.variant,
    `
export const ${names.variant.name} = (path: ${names.variant.pathType}): FieldHandle<string> => {
  const union = unions[patternOf(path)];
  const name = nameOf(path);
  const tagPath = branchPath(path);
  // Only the branch is selected, as text, so typing in one of the branch's
  // fields (or in a row, where the branch is a list) does not re-render the
  // branch picker.
  const tag = useStore(untyped.store, () =>
    branchOf(path, untyped.getFieldValue(nameOf(tagPath))),
  );
  const unionError = useError(path);
  const tagError = useError(tagPath);

  return {
    name: path,
    value: tag,
    // Zod reports a union with no branch at the union's own path, and a branch
    // it does not recognise at the tag's. Either belongs under this control.
    // The first is not held back once a branch is chosen: choosing one takes
    // that verdict away (\`release\`, below), and what is said at the union's path
    // after that is said of the branch that is there, by a rule of the
    // union's own or by the server. Held back, it was shown nowhere.
    error: listChosen(path, tag) ? undefined : (unionError ?? tagError),
    // Choosing a branch replaces the whole union with that branch's blank.
    // Keeping the old branch's fields would send them along on submit, where a
    // strict schema rejects them and a loose one silently accepts stale data.
    setValue: (text) => {
      untyped.setFieldValue(
        name,
        union !== undefined && Object.keys(union.blanks).includes(text)
          ? union.blanks[text]
          : emptyOf(path, undefined),
      );
      // Of the branch that was, its fields included.
      release((about) => about === name || about.startsWith(\`\${name}.\`) || about.startsWith(\`\${name}[\`));
    },
    onBlur: () => {
      // No \`useField\` stands behind the picker (it would subscribe to the
      // whole union), so leaving it is recorded by hand, the way
      // \`handleBlur\` records it for a field.
      untyped.setFieldMeta(name, (meta) => ({ ...meta, isTouched: true, isBlurred: true }));
      void untyped.validate("change");
    },
  };
};
`,
  )}
/** As much of a field's record as says whether a server has spoken about it. */
type ServerJudged = Readonly<{ errorMap?: Readonly<{ onServer?: unknown }> }>;

/** Lets go of what a server said about some fields, which TanStack Form leaves to whoever set it. */
const release = (about: (name: string) => boolean): void =>
  Object.entries(untyped.state.fieldMeta as Readonly<Record<string, ServerJudged | undefined>>)
    .filter(([name, meta]) => meta?.errorMap?.onServer !== undefined && about(name))
    .forEach(([name]) =>
      untyped.setFieldMeta(name, (meta) => ({
        ...meta,
        errorMap: { ...meta?.errorMap, onServer: undefined },
      })),
    );
${when(
  gives,
  `
/**
 * Takes what the form is given now, and asks the schema again. TanStack Form
 * will not submit a form it counts invalid, and a verdict on what the form
 * was given before would go on counting: no control is there to be edited.
 */
const ${HOLD_GIVEN} = (given: ${names.givenType}): void => {
  held.given = given;
  void untyped.validate("change");
};
`,
)}
export const ${names.form} = (${given.parameter}): FormHandle => {
  // What \`useForm()\` does for a form it owns: announces it to the devtools
  // while this component is mounted. \`mount\` returns its own cleanup.
  useEffect(() => ${names.instance}.mount(), []);
${given.effect}
  const submitting = useStore(untyped.store, (state) => state.isSubmitting);
  const edited = useStore(untyped.store, (state) => state.isDirty);
  const error = useStore(
    untyped.store,
    (state) =>
      messageOf(state.errorMap.onServer) ??
      // The schema's verdict on the whole form is a map of every issue by
      // path; the ones with no path (an object-level refinement that names no
      // field) are under the empty key. Held back until a submit, like a
      // field's error is held back until the field is left.
      (state.submissionAttempts > 0
        ? ${when(gives, "(")}messageOf((state.errorMap.onChange as Readonly<Record<string, unknown>> | undefined)?.[""])${when(
          gives,
          ` ??
          // And those about a given field, which has no control to stand beside.
          ${FIRST_OF_GIVEN}(
            state.errorMap.onChange as Readonly<Record<string, unknown>> | undefined,
            messageOf,
          ))`,
        )}
        : undefined),
  );

  return {
    submitting,
    edited,
    error,
    handleSubmit: (onValid) => (event) => {
      event.preventDefault();
      // What a server said was about the values it was sent. Left standing, it
      // counts against the form, and TanStack Form will not submit a form it
      // counts invalid: nothing could be sent again until something was
      // edited, though the server may no longer say what it said.
      release(() => true);
      untyped.setErrorMap({ onServer: undefined });${given.submit}

      const begun = ${names.resets}.count;${when(
        usage.number,
        `
      const ${HALF_TYPED} = ${names.unfinished}.count;`,
      )}
      const sent = ${names.instance}.state.values;

      void ${names.instance}.handleSubmit({
        onValid: async (data) => {
          const outcome = await ${UNLESS_RESET}(begun, () =>
            onValid(
              data,
              () =>
                begun === ${names.resets}.count &&${when(
                  usage.number,
                  `
                ${HALF_TYPED} === ${names.unfinished}.count &&`,
                )}
                ${SAME_VALUES}(sent, ${names.instance}.state.values),
            ),
          );
          const placed = placedIssues(outcome);

          // What the server found wrong, where it answered with anything,
          // goes under TanStack Form's "server" cause. Written to each path's
          // own record and not through \`setErrorMap\`, which files errors only
          // for fields that have registered with the form: a list and a union's
          // picker have not, and theirs would be dropped. Marked as the field's, and
          // not as the form's, the way \`setErrorMap\` marks them: TanStack Form
          // releases all the form's at once, whichever field was edited.
          Object.entries(placed)
            .filter(([path]) => path !== "")
            .forEach(([path, message]) =>
              untyped.setFieldMeta(nameOf(path), (meta) => ({
                ...meta,
                errorMap: { ...meta?.errorMap, onServer: message },
                errorSourceMap: { ...meta?.errorSourceMap, onServer: "field" },
              })),
            );
          if (placed[""] !== undefined) untyped.setErrorMap({ onServer: placed[""] });
        },
      });
    },
    // Always told what to go back to. Handed values, TanStack Form keeps them
    // as its new defaults, so a bare reset() after an edit would reopen the
    // record and not a blank form.
    reset: (values = ${names.initialValues}) => ${names.instance}.reset(values),
  };
};
`;
};

/** The state module's source. Unformatted; the CLI runs Prettier over it. */
export const emitForm = (input: StateAdapterInput, names: FormNames): string => {
  const bindings = collectBindings(input.form.fields);
  const usage = usageOf(bindings);
  const checked = checkedSchema(input, BLANKS);
  const given = givenOf(input).length > 0;

  return `import {
  ${libraryImports(usage)},
} from "@tanstack/react-form";
import { ${reactImports(usage, given)} } from "react";
import ${when(!checked.callsZod, "type ")}{ z } from "zod";

import { ${input.schemaExport} } from "./${input.schemaModule}";
${valuesSection(input, names, BLANKS)}${givenSection(input, names, "bracketed")}${pathsSection(
    bindings,
    names,
    usage,
    `They are in the form; reach them with \`${names.instance}.getFieldValue\` and \`${names.instance}.setFieldValue\`.`,
  )}${tablesSection(bindings, usage)}${checked.source}${submitsSection({
    resets: names.resets,
    ...(usage.number ? { unfinished: names.unfinished } : {}),
    holdsBack: "TanStack Form ends its submitting with whichever submit ends first.",
  })}${formSection(input, names, usage, checked)}${handlesSection(names, usage, bindings, given)}${hooksSection(input, names, usage)}`;
};
