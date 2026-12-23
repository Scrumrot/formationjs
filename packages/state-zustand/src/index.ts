import type { StateAdapter } from "@formationjs/core";
import { collectBindings } from "@formationjs/core";
import { bindingOf, branchConflicts, givenOf, tabledBlank } from "@formationjs/state-kit";

import { emitStore } from "./emit-store.js";
import { BLANKS, STORE_MODULE, storeNames } from "./names.js";

/**
 * The zustand state adapter: one self-contained store module per form, and a
 * description of the hooks it exports for the UI adapter to bind against.
 */
export const zustandAdapter: StateAdapter = (input) => {
  const names = storeNames(input.form.name);

  return {
    binding: bindingOf(names, STORE_MODULE, names.store, givenOf(input).length > 0),
    files: [{ path: `${STORE_MODULE}.ts`, content: emitStore(input, names) }],
    diagnostics: branchConflicts(collectBindings(input.form.fields), tabledBlank(BLANKS)),
  };
};
