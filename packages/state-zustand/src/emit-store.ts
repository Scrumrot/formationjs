import type { FormBindings, StateAdapterInput } from "@formationjs/core";
import { collectBindings } from "@formationjs/core";
import type { Checked, Usage } from "@formationjs/state-kit";
import {
  checkedSchema,
  DATE_HELPERS,
  DICT_TYPE,
  EMPTY_OF,
  HALF_TYPED,
  HOLD_GIVEN,
  NUMBER_HELPERS,
  OF_GIVEN,
  PATTERN_OF,
  SAME_VALUES,
  STILL,
  STILL_TYPE,
  SUBMIT_OUTCOME_TYPE,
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

import type { StoreNames } from "./names.js";
import { BLANKS } from "./names.js";

/**
 * Emits the form's state module: one self-contained zustand store plus the
 * hooks the UI binds to.
 *
 * Self-contained on purpose. The output's only runtime dependencies are
 * zustand, zod and react; there is no `@formationjs/*` runtime package for the
 * generated code to import, because the ownership model is "generate once, the
 * file is yours" (docs/plan.md §1) and a hidden runtime would take that back.
 * The price is that each form carries its own copy of ~150 lines of plumbing.
 *
 * The values, paths and handle types come from state-kit, which every state
 * adapter shares; what is written here is the part only a hand-rolled store
 * needs — the store itself, and hooks that read and write it.
 *
 * Everything below is conditional on what the form uses. That is not tidiness:
 * a user project with `noUnusedLocals` rejects a helper the form never calls,
 * so "emit the whole runtime every time" would generate code that fails to
 * compile for a form with, say, no lists.
 */

const tablesSection = (bindings: FormBindings, usage: Usage): string =>
  `${when(usage.empties, emptyValuesTable(bindings, BLANKS))}${when(
    usage.date,
    dateEncodingsTable(bindings),
  )}${when(usage.list, blankRowsTable(bindings, BLANKS))}${when(usage.variant, unionsTable(bindings, BLANKS, false))}`;

const helpersSection = (usage: Usage): string =>
  `${section("Path helpers")}
const segmentsOf = (path: string): readonly string[] => (path === "" ? [] : path.split("."));
${when(
  usage.reads,
  `
const getAt = (source: unknown, path: string): unknown =>
  segmentsOf(path).reduce<unknown>(
    (node, segment) =>
      typeof node === "object" && node !== null
        ? (node as Readonly<Record<string, unknown>>)[segment]
        : undefined,
    source,
  );
`,
)}
// Returns a copy with one path replaced; everything off that path keeps its
// identity, which is what lets each field re-render only when its own value changes.
const setAt = (source: unknown, segments: readonly string[], value: unknown): unknown => {
  const [head, ...rest] = segments;

  if (head === undefined) return value;
  if (Array.isArray(source)) {
    return source.map((item: unknown, index) =>
      String(index) === head ? setAt(item, rest, value) : item,
    );
  }

  const record =
    typeof source === "object" && source !== null
      ? (source as Readonly<Record<string, unknown>>)
      : {};

  return { ...record, [head]: setAt(record[head], rest, value) };
};

const dropKeys = <T>(dict: Dict<T>, drop: (key: string) => boolean): Dict<T> =>
  Object.fromEntries(Object.entries(dict).filter(([key]) => !drop(key)));
${when(usage.patterns, PATTERN_OF)}${when(usage.empties, EMPTY_OF)}${when(usage.number, NUMBER_HELPERS)}${when(usage.date, DATE_HELPERS)}`;

const storeSection = (
  input: StateAdapterInput,
  names: StoreNames,
  usage: Usage,
  checked: Checked,
): string => `
${section("Validation")}
// The whole schema is parsed on every change. That keeps cross-field rules
// (refinements, "end after start") correct with no dependency tracking, and it
// is fast enough for forms; if a very large form ever drags, validate on blur.
const errorsOf = (values: ${names.valuesType}): Dict<string> => {
  const result = ${checked.schema}.safeParse(values);

  return result.success
    ? {}
    : result.error.issues.reduce<Dict<string>>((errors, issue) => {
        ${
          givenOf(input).length === 0
            ? `const key = issue.path.map(String).join(".");

        // The first issue per field is the one shown.
        return key in errors ? errors : { ...errors, [key]: issue.message };`
            : `const path = issue.path.map(String).join(".");
        // A given field has no control to stand beside, so what is wrong with
        // one is the form's own.
        const ofForm = ${OF_GIVEN}(path, issue.message);
        const key = ofForm === undefined ? path : "";

        // The first issue per field is the one shown.
        return key in errors ? errors : { ...errors, [key]: ofForm ?? issue.message };`
        }
      }, {});
};
${section("Store")}
type ${names.stateType} = Readonly<{
  values: ${names.valuesType};
  /**
   * What the form was last reset to. Every change makes \`values\` a new
   * object, so while the two are one the form has not been edited.
   */
  opened: ${names.valuesType};
  /** Validation's channel: rebuilt from the schema on every change. */
  errors: Dict<string>;
  /**
   * Your channel, for errors only the server knows ("email already taken").
   * Validation never touches it; editing the field releases its entry.
   */
  serverErrors: Dict<string>;
  touched: Dict<true>;
  submitCount: number;
  submitting: boolean;
  /**
   * How many times the form has been reset. A submit notes it, and an answer
   * that arrives under a later count is about what the form held before: it is
   * dropped, and nothing of it is shown on what the form holds now.
   */
  resets: number;${when(
    usage.number,
    `
  /**
   * How many times a number field has been left holding text that is not yet
   * a number ("3e", a lone "-"). That text is the control's own, and \`values\`
   * does not have it: so this is what tells a save that is still out that
   * somebody has typed on.
   */
  unfinished: number;`,
  )}${when(
    usage.list,
    `
  /** Stable React keys per list, so removing a row does not remount the ones after it. */
  rowIds: Dict<readonly string[]>;
  nextRowId: number;`,
  )}
  setValue: (path: ${names.pathType}, value: unknown) => void;
  blur: (path: ${names.pathType}) => void;
  /** Pass "" as the path for an error that belongs to the form as a whole. */
  setFieldError: (path: ${names.pathType} | "", message: string) => void;${when(
    usage.list,
    `
  appendRow: (path: ${names.list.pathType}) => void;
  removeRow: (path: ${names.list.pathType}, index: number) => void;`,
  )}
  reset: (values?: ${names.valuesType}) => void;
  submit: (
    onValid: (data: ${names.dataType}, ${STILL}: ${STILL_TYPE}) => ${SUBMIT_OUTCOME_TYPE} | Promise<${SUBMIT_OUTCOME_TYPE}>,
  ) => Promise<void>;
}>;

const idle = (values: ${names.valuesType}) => ({
  values,
  opened: values,
  errors: errorsOf(values),
  serverErrors: {},
  touched: {},
  submitCount: 0,
  submitting: false,${when(
    usage.list,
    `
  rowIds: {},
  nextRowId: 0,`,
  )}
});
${when(
  usage.list,
  `
const rowsAt = (values: ${names.valuesType}, path: string): readonly unknown[] => {
  const rows = getAt(values, path);

  return Array.isArray(rows) ? rows : [];
};

// Stored ids are trusted only while they match the row count. reset() and
// whole-array writes replace rows without updating them; positions stand in then.
const idsFor = (ids: readonly string[] | undefined, length: number): readonly string[] =>
  ids !== undefined && ids.length === length
    ? ids
    : Array.from({ length }, (_, index) => String(index));
`,
)}
/**
 * One store per form, created at module load. It outlives the component, so a
 * form that should start fresh each time it mounts calls \`reset()\` on mount.
 */
export const ${names.store} = create<${names.stateType}>()((set, get) => ({
  ...idle(${names.initialValues}),
  resets: 0,${when(usage.number, "\n  unfinished: 0,")}

  setValue: (path, value) =>
    set((state) => {
      // The cast is the one place types are asserted rather than checked: a
      // string path cannot prove to the compiler which value it replaces.
      const values = setAt(state.values, segmentsOf(path), value) as ${names.valuesType};

      return {
        values,
        errors: errorsOf(values),
        serverErrors: dropKeys(state.serverErrors, (key) => key === path),
      };
    }),

  blur: (path) => set((state) => ({ touched: { ...state.touched, [path]: true } })),

  setFieldError: (path, message) =>
    set((state) => ({ serverErrors: { ...state.serverErrors, [path]: message } })),
${when(
  usage.list,
  `
  appendRow: (path) =>
    set((state) => {
      const rows = rowsAt(state.values, path);
      const values = setAt(state.values, segmentsOf(path), [
        ...rows,
        blankRows[patternOf(path)],
      ]) as ${names.valuesType};

      return {
        values,
        errors: errorsOf(values),
        touched: { ...state.touched, [path]: true },
        rowIds: {
          ...state.rowIds,
          [path]: [...idsFor(state.rowIds[path], rows.length), \`row-\${state.nextRowId}\`],
        },
        nextRowId: state.nextRowId + 1,
      };
    }),

  removeRow: (path, index) =>
    set((state) => {
      const rows = rowsAt(state.values, path);
      const keep = <T>(items: readonly T[]): readonly T[] =>
        items.filter((_, position) => position !== index);
      const values = setAt(state.values, segmentsOf(path), keep(rows)) as ${names.valuesType};
      // Everything keyed beneath the list has just shifted by one row. Dropping
      // it beats leaving an error or a "touched" mark pointing at a neighbour.
      const beneath = (key: string): boolean => key.startsWith(\`\${path}.\`);

      return {
        values,
        errors: errorsOf(values),
        serverErrors: dropKeys(state.serverErrors, beneath),
        touched: { ...dropKeys(state.touched, beneath), [path]: true },
        rowIds: {
          ...dropKeys(state.rowIds, beneath),
          [path]: keep(idsFor(state.rowIds[path], rows.length)),
        },
      };
    }),
`,
)}
  reset: (values = ${names.initialValues}) =>
    set((state) => ({ ...idle(values), resets: state.resets + 1 })),

  submit: async (onValid) => {
    const { values: sent, resets: begun${when(usage.number, `, unfinished: ${HALF_TYPED}`)} } = get();
    const result = ${checked.schema}.safeParse(sent);
    const here = (): boolean => get().resets === begun;

    // Counting the attempt is what reveals errors on fields never visited.
    set((state) => ({ submitCount: state.submitCount + 1 }));

    if (!result.success) return;

    // What a server said about the values before is not known of these. It is
    // about to judge the whole of what it is sent, so an issue it does not
    // name again is one it no longer has.
    set({ submitting: true, serverErrors: {} });
    try {
      const outcome = await onValid(
        result.data,
        () =>
          here() &&${when(
            usage.number,
            `
          ${HALF_TYPED} === get().unfinished &&`,
          )}
          ${SAME_VALUES}(sent, get().values),
      );

      if (!here()) return;

      // What the server found wrong, where it answered with anything, beside
      // whatever \`onValid\` filed itself with \`setFieldError\`.
      set((state) => ({ serverErrors: { ...state.serverErrors, ...placedIssues(outcome) } }));
    } finally {
      // Under a later count it is another submit's to say, or nobody's.
      if (here()) set({ submitting: false });
    }
  },
}));
`;

const hooksSection = (input: StateAdapterInput, names: StoreNames, usage: Usage): string => {
  const given = givenHook(input, names, `${names.store}.getState().reset()`);

  return `
${section("Hooks")}
${when(
  usage.reads,
  `
// A server error shows at once; a validation error waits until the user has
// left the field or tried to submit, so a blank form is not a wall of red.
const useError = (path: string): string | undefined =>
  ${names.store}(
    (state) =>
      state.serverErrors[path] ??
      (state.touched[path] === true || state.submitCount > 0 ? state.errors[path] : undefined),
  );
`,
)}${when(
    usage.control,
    `
// Each selector returns one field's slice, so a keystroke re-renders that
// field's control and nothing else.
const useBinding = (path: ${names.pathType}) => ({
  value: ${names.store}((state) => getAt(state.values, path)),
  error: useError(path),
  setValue: ${names.store}((state) => state.setValue),
  blur: ${names.store}((state) => state.blur),
});
`,
  )}${when(
    usage.text,
    `
export const ${names.hooks.text.name} = (path: ${names.hooks.text.pathType}): FieldHandle<string> => {
  const { value, error, setValue, blur } = useBinding(path);

  return {
    name: path,
    value: typeof value === "string" ? value : "",
    error,
    setValue: (text) => setValue(path, text === "" ? emptyOf(path, "") : text),
    onBlur: () => blur(path),
  };
};
`,
  )}${when(
    usage.number,
    `
export const ${names.hooks.number.name} = (path: ${names.hooks.number.pathType}): FieldHandle<string> => {
  const { value, error, setValue, blur } = useBinding(path);
  // The text as typed, honoured only while the store still holds what it
  // parsed to. Without it "1." would snap back to "1" mid-keystroke and a
  // decimal could never be typed; with it, an outside write (reset, a server
  // value) still wins because the stored value no longer matches.
  const [typed, setTyped] = useState<Readonly<{ text: string; stored: unknown }> | undefined>(
    undefined,
  );

  return {
    name: path,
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
      // Counted, since \`values\` will not show it: a save that is still
      // out is told by it that somebody has typed on.
      if (parsed === "unfinished") {
        ${names.store}.setState((state) => ({ unfinished: state.unfinished + 1 }));
      } else setValue(path, stored);
    },
    onBlur: () => {
      setTyped(undefined);
      blur(path);
    },
  };
};
`,
  )}${when(
    usage.boolean,
    `
export const ${names.hooks.boolean.name} = (path: ${names.hooks.boolean.pathType}): FieldHandle<boolean> => {
  const { value, error, setValue, blur } = useBinding(path);

  return {
    name: path,
    value: value === true,
    error,
    setValue: (next) => setValue(path, next),
    onBlur: () => blur(path),
  };
};
`,
  )}${when(
    usage.choice,
    `
export const ${names.hooks.choice.name} = (
  path: ${names.hooks.choice.pathType},
  options: readonly ${names.optionType}[],
): FieldHandle<string> => {
  const { value, error, setValue, blur } = useBinding(path);

  return {
    name: path,
    // The control speaks text; the store keeps the option's own value, so a
    // numeric enum stays a number in what gets submitted.
    value: typeof value === "string" || typeof value === "number" ? String(value) : "",
    error,
    setValue: (text) =>
      setValue(
        path,
        options.find((option) => String(option.value) === text)?.value ??
          emptyOf(path, undefined),
      ),
    onBlur: () => blur(path),
  };
};
`,
  )}${when(
    usage.date,
    `
export const ${names.hooks.date.name} = (path: ${names.hooks.date.pathType}): FieldHandle<string> => {
  const { value, error, setValue, blur } = useBinding(path);
  const encoding = dateEncodings[patternOf(path)] ?? "iso-date";

  return {
    name: path,
    value: dateToText(value, encoding),
    error,
    setValue: (text) =>
      setValue(path, text === "" ? emptyOf(path, undefined) : textToDate(text, encoding)),
    onBlur: () => blur(path),
  };
};
`,
  )}${when(
    usage.list,
    `
export const ${names.list.name} = (path: ${names.list.pathType}): ListHandle => {
  // Two primitive-ish selections rather than one derived array: a selector that
  // builds a fresh array on every call would re-render forever.
  const length = ${names.store}((state) => rowsAt(state.values, path).length);
  const ids = ${names.store}((state) => state.rowIds[path]);
  const error = useError(path);
  const appendRow = ${names.store}((state) => state.appendRow);
  const removeRow = ${names.store}((state) => state.removeRow);

  return {
    ids: idsFor(ids, length),
    error,
    append: () => appendRow(path),
    remove: (index) => removeRow(path, index),
  };
};
`,
  )}${when(
    usage.variant,
    `
export const ${names.variant.name} = (path: ${names.variant.pathType}): FieldHandle<string> => {
  const union = unions[patternOf(path)];
  const tagPath = branchPath(path);
  // Only the branch is selected, as text, so typing in one of the branch's
  // fields (or in a row, where the branch is a list) does not re-render the
  // branch picker.
  const tag = ${names.store}((state) => branchOf(path, getAt(state.values, tagPath)));
  // Zod reports a union with no branch at the union's own path, and a branch
  // it does not recognise at the tag's. Either belongs under this control.
  const unionError = useError(path);
  const tagError = useError(tagPath);
  const setValue = ${names.store}((state) => state.setValue);
  const blur = ${names.store}((state) => state.blur);

  return {
    name: path,
    value: tag,
    error: listChosen(path, tag) ? undefined : (unionError ?? tagError),
    // Choosing a branch replaces the whole union with that branch's blank.
    // Keeping the old branch's fields would send them along on submit, where a
    // strict schema rejects them and a loose one silently accepts stale data.
    setValue: (text) =>
      setValue(
        path,
        union !== undefined && Object.keys(union.blanks).includes(text)
          ? union.blanks[text]
          : emptyOf(path, undefined),
      ),
    onBlur: () => blur(path),
  };
};
`,
  )}${when(
    givenOf(input).length > 0,
    `
// Takes what the form is given now, and asks the schema again: its verdict was
// about what the form was given before.
const ${HOLD_GIVEN} = (given: ${names.givenType}): void => {
  held.given = given;
  ${names.store}.setState((state) => ({ errors: errorsOf(state.values) }));
};
`,
  )}
export const ${names.form} = (${given.parameter}): FormHandle => {${given.effect}
  const submitting = ${names.store}((state) => state.submitting);
  const edited = ${names.store}((state) => state.values !== state.opened);
  const error = ${names.store}(
    (state) => state.serverErrors[""] ?? (state.submitCount > 0 ? state.errors[""] : undefined),
  );
  const submit = ${names.store}((state) => state.submit);
  const reset = ${names.store}((state) => state.reset);

  return {
    submitting,
    edited,
    error,
    handleSubmit: (onValid) => (event) => {
      event.preventDefault();${given.submit}
      void submit(onValid);
    },
    reset: (values) => reset(values),
  };
};
`;
};

/** The state module's source. Unformatted; the CLI runs Prettier over it. */
export const emitStore = (input: StateAdapterInput, names: StoreNames): string => {
  const bindings = collectBindings(input.form.fields);
  const usage = usageOf(bindings);
  const checked = checkedSchema(input, BLANKS);
  const given = givenOf(input).length > 0;
  const fromReact = [
    ...(given ? ["useEffect", "useRef"] : []),
    ...(usage.number ? ["useState"] : []),
  ];

  return `${when(fromReact.length > 0, `import { ${fromReact.join(", ")} } from "react";\n`)}import ${when(!checked.callsZod, "type ")}{ z } from "zod";
import { create } from "zustand";

import { ${input.schemaExport} } from "./${input.schemaModule}";
${valuesSection(input, names, BLANKS)}${givenSection(input, names)}${pathsSection(
    bindings,
    names,
    usage,
    `They are in the store; bind them through \`${names.store}\`.`,
  )}
${DICT_TYPE}
${when(usage.patterns, section("Field tables"))}${tablesSection(bindings, usage)}${helpersSection(usage)}${checked.source}${submitsSection({})}${storeSection(input, names, usage, checked)}${handlesSection(names, usage, bindings, given)}${hooksSection(input, names, usage)}`;
};
