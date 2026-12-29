import type { FormBindings, StateAdapterInput } from "@formationjs/core";
import { collectBindings, unusedName } from "@formationjs/core";
import type { Checked, Usage } from "@formationjs/state-kit";
import {
  checkedSchema,
  DATE_HELPERS,
  DICT_TYPE,
  FIRST_OF_GIVEN,
  HALF_TYPED,
  HOLD_GIVEN,
  PATTERN_OF,
  SAME_VALUES,
  blankRowsTable,
  dateEncodingsTable,
  givenHook,
  givenNames,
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
 * Emits the form's state module for formstand: one `createForm` instance, and
 * the contract's hooks as thin wrappers over formstand's own.
 *
 * Where the zustand adapter has to write a store, this one has a library that
 * already is one, so the rule here is to add nothing formstand does itself:
 * when an error becomes visible is formstand's validation `mode`, not a
 * touched-or-submitted check of our own, and row identity is
 * `useFieldArray`'s.
 *
 * That includes what a cleared field holds. `useField` reads it off the
 * schema (`emptyValue`, `clearable`) and the hooks below write exactly that,
 * so a generated control clears a field to the same value formstand's own
 * `TextField` would. The one place this differs from a store the generator
 * writes itself is a field that is both optional and nullable: formstand says
 * `undefined`, the zustand output says `null`.
 *
 * What is left to generate is what formstand cannot know: the form's blank
 * starting values (printed under the same rule, see `BLANKS`), the row each
 * list appends, the blank each union branch starts from, and how each date is
 * stored.
 */

/** Which of formstand's exports the module uses, so none is imported unused. */
const formstandImports = (usage: Usage, given: boolean): string => {
  const values = [
    "createForm",
    ...(usage.control ? ["useField"] : []),
    ...(usage.list ? ["useFieldArray"] : []),
    "useFormError",
    ...(usage.variant ? ["getAtPath"] : []),
    ...(usage.variant || given ? ["useFormSelector"] : []),
    "useIsDirty",
    "useIsSubmitting",
    ...(usage.number ? ["numberToInputText", "parseNumberText"] : []),
  ];
  const types = [
    ...(usage.list ? ["FieldArrayFormApi"] : []),
    // Always: the form hook hands a server's issues over by plain path.
    "FieldFormApi",
  ];

  return [...values, ...types.map((name) => `type ${name}`)]
    .sort((a, b) => a.replace("type ", "").localeCompare(b.replace("type ", "")))
    .join(",\n  ");
};

const tablesSection = (bindings: FormBindings, usage: Usage): string => {
  // Lists and unions are looked up by path pattern; dates too, though only
  // the ones stored as something other than plain "YYYY-MM-DD" text have an
  // entry. Field blanks are not tabled at all: formstand answers those.
  const tabled = usage.date || usage.list || usage.variant;

  return when(
    tabled,
    `${section("Field tables")}
${DICT_TYPE}
${when(usage.date, dateEncodingsTable(bindings))}${when(
      usage.list,
      blankRowsTable(bindings, BLANKS),
    )}${when(usage.variant, unionsTable(bindings, BLANKS, true))}${PATTERN_OF}${when(
      usage.date,
      DATE_HELPERS,
    )}`,
  );
};

const formSection = (
  input: StateAdapterInput,
  names: FormNames,
  usage: Usage,
  checked: Checked,
): string => `
${section("Form")}
const ${names.made} = createForm(${checked.schema}, {
  // The cast is deliberate. A form starts blank, and "blank" has no spelling in
  // the schema's input type for a required number or a required choice; the
  // working values admit \`undefined\` there and validation reports the gap.
  initialValues: ${names.initialValues} as unknown as z.input<typeof ${input.schemaExport}>,
  // A field is judged when it is left and on every change after that, so a
  // blank form is not a wall of red and a fixed mistake clears as it is typed.
  mode: "onTouched",
});

/**
 * The formstand form. One per module, created at load: it outlives the
 * component, so a form that should start fresh each time it mounts calls
 * \`${names.instance}.reset()\` on mount.
 *
 * Everything formstand offers hangs off this object: \`setError\` for a
 * verdict only the server knows, \`useIsDirty(${names.instance})\`, \`diff()\`,
 * the devtools panel. Its \`reset\` is formstand's, counted.
 */
export const ${names.instance}: typeof ${names.made} = {
  ...${names.made},
  reset: (...to) => {
    ${names.resets}.count += 1;
    ${names.made}.reset(...to);
    // formstand goes on saying "submitting" over a reset, for as long as
    // anything is out. What is out is no longer this form's.
    ${names.made}.setSubmitting(false);
  },
};

// formstand types a path against the schema's input, and that type cannot
// name a field inside one branch of a union ("payment.last4"). The hooks below
// take this module's own path unions instead and bind by plain string, which
// is the binding formstand provides for exactly that case. So does the form
// hook, for the paths a server names. It is the same object: the schema still
// travels with it, so blanks are still read from it.
const untyped: FieldFormApi${when(usage.list, " & FieldArrayFormApi")} = ${names.instance};
`;

const hooksSection = (input: StateAdapterInput, names: FormNames, usage: Usage): string => {
  const given = givenHook(
    input,
    names,
    `${names.instance}.reset(${names.initialValues} as unknown as Parameters<typeof ${names.instance}.reset>[0])`,
  );
  const gives = givenOf(input).length > 0;
  // What is wrong with the form as a whole, by the hook's own name for it. A
  // form called Of has that name, and the hook has to ask the form.
  const ofForm = unusedName("ofForm", [names.instance], () => "ofTheForm");

  return `
${section("Hooks")}
${when(
  usage.text,
  `
export const ${names.hooks.text.name} = (path: ${names.hooks.text.pathType}): FieldHandle<string> => {
  const field = useField(untyped, path);

  return {
    name: field.path,
    value: typeof field.value === "string" ? field.value : "",
    error: field.firstError,
    // A cleared optional field goes back to undefined and a nullable one to
    // null. A required string stays "": that is a value the schema can judge,
    // where a hole would be a type error the user cannot act on.
    setValue: (text) => field.setValue(text === "" && field.clearable ? field.emptyValue : text),
    onBlur: field.onBlur,
  };
};
`,
)}${when(
    usage.number,
    `
export const ${names.hooks.number.name} = (path: ${names.hooks.number.pathType}): FieldHandle<string> => {
  const field = useField(untyped, path);
  const value = field.value;
  // The text as typed, honoured only while the form still holds what it
  // parsed to. Without it "1." would snap back to "1" mid-keystroke and a
  // decimal could never be typed; with it, an outside write (reset, a server
  // value) still wins because the stored value no longer matches.
  const [typed, setTyped] = useState<Readonly<{ text: string; stored: unknown }> | undefined>(
    undefined,
  );

  return {
    name: field.path,
    value:
      typed !== undefined && Object.is(typed.stored, value)
        ? typed.text
        : numberToInputText(typeof value === "number" ? value : undefined),
    error: field.firstError,
    setValue: (text) => {
      const parsed = parseNumberText(text);
      // "-" and "1e" are on their way to being numbers: keep the text, leave
      // the stored value alone rather than flashing a "required" error.
      const stored =
        parsed.kind === "invalid"
          ? value
          : parsed.kind === "number"
            ? parsed.value
            : field.emptyValue;

      setTyped({ text, stored });
      // Counted, since the form's values will not show it: a save that is
      // still out is told by it that somebody has typed on.
      if (parsed.kind === "invalid") ${names.unfinished}.count += 1;
      else field.setValue(stored);
    },
    onBlur: () => {
      setTyped(undefined);
      field.onBlur();
    },
  };
};
`,
  )}${when(
    usage.boolean,
    `
export const ${names.hooks.boolean.name} = (path: ${names.hooks.boolean.pathType}): FieldHandle<boolean> => {
  const field = useField(untyped, path);

  return {
    name: field.path,
    value: field.value === true,
    error: field.firstError,
    setValue: field.setValue,
    onBlur: field.onBlur,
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
  const field = useField(untyped, path);
  const value = field.value;

  return {
    name: field.path,
    // The control speaks text; the form keeps the option's own value, so a
    // numeric enum stays a number in what gets submitted.
    value: typeof value === "string" || typeof value === "number" ? String(value) : "",
    error: field.firstError,
    // No option chosen is written as the field's blank even where the schema
    // requires a choice: "" is not one of the options, so it could only ever
    // be reported as an invalid value rather than a missing one.
    setValue: (text) =>
      field.setValue(
        options.find((option) => String(option.value) === text)?.value ?? field.emptyValue,
      ),
    onBlur: field.onBlur,
  };
};
`,
  )}${when(
    usage.date,
    `
export const ${names.hooks.date.name} = (path: ${names.hooks.date.pathType}): FieldHandle<string> => {
  const field = useField(untyped, path);
  const encoding = dateEncodings[patternOf(path)] ?? "iso-date";

  return {
    name: field.path,
    value: dateToText(field.value, encoding),
    error: field.firstError,
    setValue: (text) => field.setValue(text === "" ? field.emptyValue : textToDate(text, encoding)),
    onBlur: field.onBlur,
  };
};
`,
  )}${when(
    usage.list,
    `
export const ${names.list.name} = (path: ${names.list.pathType}): ListHandle => {
  const list = useFieldArray(untyped, path);

  return {
    // formstand's row ids survive removes and reorders, which is what keeps a
    // row's controls mounted when the one above it goes away.
    ids: list.fields.map((row) => row.id),
    error: list.firstError,
    append: () => list.push(blankRows[patternOf(path)]),
    remove: list.remove,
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
  const tag = useFormSelector(untyped, (state) =>
    branchOf(path, getAtPath(state.values, tagPath)),
  );
  const unionError = useFormSelector(untyped, (state) => state.errors[path]?.[0]);
  const tagError = useFormSelector(untyped, (state) => state.errors[tagPath]?.[0]);
  const chosen = tag !== "";

  return {
    name: path,
    value: tag,
    // Zod reports a union with no branch at the union's own path, and a branch
    // it does not recognise at the tag's. Either belongs under this control.
    // The first is not held back once a branch is chosen: choosing one takes
    // that verdict away (\`clearErrors\`, below), and what is said at the union's path
    // after that is said of the branch that is there, by a rule of the
    // union's own or by the server. Held back, it was shown nowhere.
    error: listChosen(path, tag) ? undefined : (unionError ?? tagError),
    // Choosing a branch replaces the whole union with that branch's blank.
    // Keeping the old branch's fields would send them along on submit, where a
    // strict schema rejects them and a loose one silently accepts stale data.
    setValue: (text) => {
      untyped.setValue(
        path,
        union !== undefined && Object.keys(union.blanks).includes(text)
          ? union.blanks[text]
          : union?.empty,
      );
      // And what was said of the branch before goes with it, under the union
      // as well as at it. formstand keeps a verdict until the field is judged
      // again, and nothing judges the picker of a branch already chosen.
      untyped.clearErrors(path);
    },
    onBlur: () => {
      untyped.setTouched(path, true);
      // Leaving the picker with nothing chosen is the one case judged here.
      // Once a branch exists, validating the union would light up every field
      // of it; those fields validate themselves as they are left.
      if (!chosen) untyped.validateField(path);
    },
  };
};
`,
  )}${when(
    gives,
    `
// Takes what the form is given now. What the schema said of what it was given
// before goes with that. What a server said of it is the form's own error, as
// anything of the server's with no control to stand beside is, and stands
// until the next submit.
const ${HOLD_GIVEN} = (given: ${names.givenType}): void => {
  held.given = given;
  ${givenNames(input)}.forEach((name) => untyped.clearErrors(name));
};
`,
  )}
export const ${names.form} = (${given.parameter}): FormHandle => {${given.effect}
  const submitting = useIsSubmitting(${names.instance});
  const edited = useIsDirty(${names.instance});
  ${
    gives
      ? `const ${ofForm} = useFormError(${names.instance})?.[0];
  // A given field has no control to stand beside, so what is wrong with one
  // is said here.
  const ofFields = useFormSelector(untyped, (state) =>
    ${FIRST_OF_GIVEN}(state.errors, (error) =>
      Array.isArray(error) && typeof error[0] === "string" ? error[0] : undefined,
    ),
  );
  const error = ${ofForm} ?? ofFields;`
      : `const error = useFormError(${names.instance})?.[0];`
  }

  return {
    submitting,
    edited,
    error,
    handleSubmit: (onValid) => (event) => {${given.submit}
      const begun = ${names.resets}.count;${when(
        usage.number,
        `
      const ${HALF_TYPED} = ${names.unfinished}.count;`,
      )}
      const sent = ${names.instance}.getState().values;

      // formstand resolves rather than rejects when \`onValid\` throws, so that
      // its handler is safe to hand to a form. Rejecting here keeps a failed
      // save from passing in silence: it reaches the console and any error
      // reporting. To show it in the form, catch it in \`onSubmit\` and call
      // \`${names.instance}.setError("", message)\`.
      void ${names.instance}
        .handleSubmit(
          async (data) => {
          // What a server said about the values before is not known of these:
          // it is about to judge the whole of what it is sent, so an issue it
          // does not name again is one it no longer has. Nothing of
          // validation's is lost with it. This runs only for values the schema
          // accepts, so the server's are the only errors there are.
          untyped.clearErrors();

          const outcome = await onValid(
            data,
            () =>
              begun === ${names.resets}.count &&${when(
                usage.number,
                `
              ${HALF_TYPED} === ${names.unfinished}.count &&`,
              )}
              ${SAME_VALUES}(sent, ${names.instance}.getState().values),
          );

          if (begun !== ${names.resets}.count) return;

          // What the server found wrong, where it answered with anything,
          // goes into formstand's own channel for it.
          Object.entries(placedIssues(outcome)).forEach(([path, message]) =>
            untyped.setError(path, message),
          );
          },
          // formstand skips a submit while another is out, one the form was
          // since reset from too. Where the form is not submitting, only such a
          // one can be, and this one is sent.
          { force: !${names.instance}.getState().isSubmitting },
        )(event)
        .then((result) => {
          // Said here and not left to formstand, which says it once nothing is
          // out at all: one the form was reset from may still be.
          if (result.kind !== "skipped" && begun === ${names.resets}.count) {
            ${names.instance}.setSubmitting(false);
          }

          return result.kind === "error" ? Promise.reject(result.error) : undefined;
        });
    },
    // Always told what to go back to. Handed values, formstand keeps them as
    // its new starting point, so a bare reset() after an edit would reopen the
    // record and not a blank form. The cast is the one at \`createForm\`: the
    // working values admit a blank the schema's input type has no spelling for.
    reset: (values = ${names.initialValues}) =>
      ${names.instance}.reset(
        values as unknown as Parameters<typeof ${names.instance}.reset>[0],
      ),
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
  const fromReact = [
    ...(given ? ["useEffect", "useRef"] : []),
    ...(usage.number ? ["useState"] : []),
  ];

  return `import {
  ${formstandImports(usage, given)},
} from "formstand";
${when(fromReact.length > 0, `import { ${fromReact.join(", ")} } from "react";\n`)}import ${when(!checked.callsZod, "type ")}{ z } from "zod";

import { ${input.schemaExport} } from "./${input.schemaModule}";
${valuesSection(input, names, BLANKS)}${givenSection(input, names, "dotted")}${pathsSection(
    bindings,
    names,
    usage,
    `They are in the form; bind them with formstand's own \`useField(${names.instance}, path)\`.`,
  )}${tablesSection(bindings, usage)}${checked.source}${submitsSection({
    resets: names.resets,
    ...(usage.number ? { unfinished: names.unfinished } : {}),
  })}${formSection(input, names, usage, checked)}${handlesSection(names, usage, bindings, given)}${hooksSection(input, names, usage)}`;
};
