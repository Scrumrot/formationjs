import type { StateAdapter } from "@formationjs/core";
import { collectBindings } from "@formationjs/core";
import type { BlankRule } from "@formationjs/state-kit";
import { bindingOf, blankOf, branchConflicts, givenOf } from "@formationjs/state-kit";

import { emitForm } from "./emit-form.js";
import { BLANKS, FORM_MODULE, formNames } from "./names.js";

export { FORM_MODULE } from "./names.js";

/**
 * formstand reads a field's blank from the schema at its path. Inside a
 * `z.discriminatedUnion`, which is what a schema generated here has, that is
 * the branch the form is in. Inside a `z.union`, which an authored schema may
 * have, it is the first branch that declares the key, whose answer then serves
 * every branch. The IR does not say which of the two it was read from.
 */
const firstDeclared: BlankRule = {
  policy: BLANKS,
  pick: (sharing) => (sharing[0] === undefined ? undefined : blankOf(sharing[0].field, BLANKS)),
  says: (blank) =>
    `formstand asks the branch that is chosen in a z.discriminatedUnion, so each clears to its own. In a z.union it asks the first branch that declares the field, and a cleared control writes ${blank} in every one.`,
  severity: "info",
};

/**
 * The formstand state adapter: a `createForm` instance per form, and the
 * contract's hooks as wrappers over formstand's `useField` and `useFieldArray`.
 *
 * The UI adapter cannot tell this from the zustand one — the hooks have the
 * same names, paths and handle shapes — which is the claim the adapter seam
 * makes, here tested by a second implementation.
 */
export const formstandAdapter: StateAdapter = (input) => {
  const names = formNames(input.form.name);

  return {
    binding: bindingOf(names, FORM_MODULE, names.instance, givenOf(input).length > 0),
    files: [{ path: `${FORM_MODULE}.ts`, content: emitForm(input, names) }],
    diagnostics: branchConflicts(collectBindings(input.form.fields), firstDeclared),
  };
};
