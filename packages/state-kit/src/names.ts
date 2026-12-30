import type { ControlKind, HookRef, ImportMap, StateBinding } from "@formationjs/core";
import { camelCase } from "@formationjs/core";

/**
 * Every identifier of the state/UI contract that a state module declares,
 * derived from the form's name in one place. The emitter writes these names
 * and the binding advertises them, so the two cannot disagree about what a
 * hook is called — and two state adapters cannot disagree either, which is
 * what lets a project switch `--state` without touching its own imports of
 * `useProfileText` or `ProfileValues`.
 */
export type StateNames = Readonly<{
  /** The hook returning the form handle. */
  form: string;
  hooks: Readonly<Record<ControlKind, HookRef>>;
  list: HookRef;
  variant: HookRef;
  valuesType: string;
  dataType: string;
  pathType: string;
  unboundPathType: string;
  optionType: string;
  initialValues: string;
  /** The type a record the form opens on may arrive as. */
  storedType: string;
  /** The function from such a record to the form's working values. */
  valuesFrom: string;
  /** The type of the values of the fields the form is given (see `./given`). */
  givenType: string;
  /** The function from a stored record to those values. */
  givenFrom: string;
}>;

/**
 * What a library's form object is called in a form's own module: `profileForm`.
 *
 * Unless that is the name of the library's function the module makes it with.
 * A schema called `Create` gave `createForm`, which formstand exports, and one
 * called `Use` gave `useForm`: a module that imported a name and declared it.
 */
export const instanceName = (formName: string): string => {
  const name = `${camelCase(formName)}Form`;

  return LIBRARY_NAMES.includes(name) ? `${camelCase(formName)}FormInstance` : name;
};

/** Of what the form libraries export, the names a schema's could come out as. */
const LIBRARY_NAMES: readonly string[] = ["createForm", "useForm"];

/**
 * What a library's form goes by in its own module: the instance, and what the
 * module holds beside it that nothing outside reads.
 *
 * Those are named after the form, as the instance is, and not by a short word.
 * The module imports the schema under the name its author exported it by, and
 * a schema exported as `reset` or `resets` (a password reset's form) made a
 * module that imported a name and declared it, which does not compile.
 */
export type InstanceNames = Readonly<{
  /** `profileForm`: the form, as an app reaches it. */
  instance: string;
  /** `profileFormMade`: the library's own object, where the instance is that with its resets counted. */
  made: string;
  /** `profileFormResets`: how many times the form has been reset. */
  resets: string;
  /** `profileFormUnfinished`: how many times a number has been left half typed. */
  unfinished: string;
}>;

export const instanceNames = (formName: string): InstanceNames => {
  const instance = instanceName(formName);

  return {
    instance,
    made: `${instance}Made`,
    resets: `${instance}Resets`,
    unfinished: `${instance}Unfinished`,
  };
};

export const stateNames = (formName: string): StateNames => {
  const hook = (kind: string): HookRef => ({
    name: `use${formName}${kind}`,
    pathType: `${formName}${kind}Path`,
  });

  return {
    form: `use${formName}Form`,
    hooks: {
      text: hook("Text"),
      number: hook("Number"),
      boolean: hook("Boolean"),
      choice: hook("Choice"),
      date: hook("Date"),
    },
    list: hook("List"),
    variant: hook("Variant"),
    valuesType: `${formName}Values`,
    dataType: `${formName}Data`,
    pathType: `${formName}Path`,
    unboundPathType: `${formName}UnboundPath`,
    // Unprefixed: its shape is the same for every form, and the controls name it in their props.
    optionType: "ChoiceOption",
    initialValues: `${camelCase(formName)}InitialValues`,
    storedType: `${formName}Stored`,
    valuesFrom: `${camelCase(formName)}ValuesFrom`,
    givenType: `${formName}Given`,
    givenFrom: `${camelCase(formName)}GivenFrom`,
  };
};

/**
 * The binding a UI adapter builds against.
 *
 * `instance` is whatever the library's own handle on the form is called (the
 * zustand store hook, the formstand form): the one name that differs between
 * adapters, re-exported from the folder's index beside the names they share.
 */
/**
 * The two types a state module exports for what a submit can be answered
 * with. They are not named after the form: they are the same in every form's
 * module, like `FormHandle`, and are imported from the module and not from the
 * folder's index, which re-exports only what is the form's own.
 */
export const SUBMIT_ISSUE_TYPE = "SubmitIssue";
export const SUBMIT_OUTCOME_TYPE = "SubmitOutcome";

export const bindingOf = (
  names: StateNames,
  module: string,
  instance: string,
  /** Whether the form has fields whoever draws it gives the values of. */
  given = false,
): StateBinding => {
  const from = `./${module}`;
  const value = (name: string): readonly [string, ImportMap[string]] => [
    name,
    { from, typeOnly: false },
  ];
  const type = (name: string): readonly [string, ImportMap[string]] => [
    name,
    { from, typeOnly: true },
  ];
  const hooks = [...Object.values(names.hooks), names.list, names.variant];

  return {
    module,
    hooks: names.hooks,
    list: names.list,
    variant: names.variant,
    form: names.form,
    dataType: names.dataType,
    valuesFrom: names.valuesFrom,
    initialValues: names.initialValues,
    outcomeType: SUBMIT_OUTCOME_TYPE,
    optionType: names.optionType,
    ...(given ? { given: { type: names.givenType, from: names.givenFrom } } : {}),
    imports: Object.fromEntries([
      ...hooks.flatMap((hook) => [value(hook.name), type(hook.pathType)]),
      value(names.form),
      type(names.dataType),
      type(SUBMIT_OUTCOME_TYPE),
      type(names.optionType),
      ...(given ? [type(names.givenType)] : []),
    ]),
    publicValues: [
      instance,
      names.form,
      names.initialValues,
      names.valuesFrom,
      ...(given ? [names.givenFrom] : []),
    ],
    publicTypes: [
      names.valuesType,
      names.dataType,
      names.pathType,
      names.storedType,
      ...(given ? [names.givenType] : []),
    ],
  };
};
