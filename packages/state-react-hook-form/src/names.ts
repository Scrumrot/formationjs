import type { BlankPolicy, InstanceNames, StateNames } from "@formationjs/state-kit";
import { instanceNames, stateNames } from "@formationjs/state-kit";

/**
 * react-hook-form has no opinion on what a cleared field holds — it stores
 * whatever `onChange` is given — so the generator answers, as it does for the
 * store it writes itself: `null` wherever the schema allows it.
 */
export const BLANKS: BlankPolicy = "prefer-null";

/** File holding the form, relative to the form folder. */
export const FORM_MODULE = "form";

/**
 * The contract's names, plus the form object react-hook-form's own API hangs
 * off and what the module holds beside it. Two of those are this adapter's
 * alone, and are named after the form for the reason the others are: a schema
 * exported as `reset` or as `resolver` is imported under that name.
 */
export type FormNames = StateNames &
  InstanceNames &
  Readonly<{
    /** `profileFormReset`: react-hook-form's `reset`, counted. */
    reset: string;
    /** `profileFormResolver`: the schema, as react-hook-form asks it. */
    resolver: string;
  }>;

export const formNames = (formName: string): FormNames => {
  // `profileForm`: what `useForm()` would have returned, minus `formState`.
  const beside = instanceNames(formName);

  return {
    ...stateNames(formName),
    ...beside,
    reset: `${beside.instance}Reset`,
    resolver: `${beside.instance}Resolver`,
  };
};
