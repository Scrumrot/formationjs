import { camelCase } from "@formationjs/core";
import type { BlankPolicy, StateNames } from "@formationjs/state-kit";
import { stateNames } from "@formationjs/state-kit";

/**
 * TanStack Form has no opinion on what a cleared field holds — it stores
 * whatever `handleChange` is given — so the generator answers, as it does for
 * the store it writes itself: `null` wherever the schema allows it.
 */
export const BLANKS: BlankPolicy = "prefer-null";

/** File holding the form, relative to the form folder. */
export const FORM_MODULE = "form";

/** The contract's names, plus the form object TanStack Form's own API hangs off. */
export type FormNames = StateNames & Readonly<{ instance: string }>;

export const formNames = (formName: string): FormNames => ({
  ...stateNames(formName),
  // `profileForm`: the `FormApi` that `useForm()` would have made in a component.
  instance: `${camelCase(formName)}Form`,
});
