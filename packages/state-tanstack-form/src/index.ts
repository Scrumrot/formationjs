import type { StateAdapter } from "@formationjs/core";
import { collectBindings } from "@formationjs/core";
import { bindingOf, branchConflicts, givenOf, tabledBlank } from "@formationjs/state-kit";

import { emitForm } from "./emit-form.js";
import { BLANKS, FORM_MODULE, formNames } from "./names.js";

export { FORM_MODULE } from "./names.js";

/**
 * The TanStack Form state adapter: one `FormApi` per module, validated by the
 * schema as a Standard Schema, and the contract's hooks as wrappers over
 * `useField` and the form's own array operations.
 *
 * Of the form libraries so far this is the one built most like the contract:
 * a form is a store, a field subscribes to its own slice, and nothing needs a
 * provider. See the header of `emit-form.ts` for the two places it still had
 * to be met halfway — how it spells a row's path, and when it validates.
 */
export const tanstackFormAdapter: StateAdapter = (input) => {
  const names = formNames(input.form.name);

  return {
    binding: bindingOf(names, FORM_MODULE, names.instance, givenOf(input).length > 0),
    files: [{ path: `${FORM_MODULE}.ts`, content: emitForm(input, names) }],
    diagnostics: branchConflicts(collectBindings(input.form.fields), tabledBlank(BLANKS)),
  };
};
