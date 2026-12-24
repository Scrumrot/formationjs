import type { BlankPolicy, InstanceNames, StateNames } from "@formationjs/state-kit";
import { instanceNames, stateNames } from "@formationjs/state-kit";

/**
 * TanStack Form has no opinion on what a cleared field holds — it stores
 * whatever `handleChange` is given — so the generator answers, as it does for
 * the store it writes itself: `null` wherever the schema allows it.
 */
export const BLANKS: BlankPolicy = "prefer-null";

/** File holding the form, relative to the form folder. */
export const FORM_MODULE = "form";

/**
 * The contract's names, plus the form object TanStack Form's own API hangs
 * off and what the module holds beside it. There is no `made` here: the
 * instance is the library's own object, with its `reset` replaced on it.
 */
export type FormNames = StateNames & Omit<InstanceNames, "made">;

export const formNames = (formName: string): FormNames => ({
  ...stateNames(formName),
  // `profileForm`: the `FormApi` that `useForm()` would have made in a component.
  ...instanceNames(formName),
});
