import { major } from "@mui/material/version";

/**
 * What the specs need to know about the UI kit when it is MUI.
 *
 * The specs drive every form by role and label, which is the same under any
 * kit, so this is small: only the question "is this run really against the kit
 * its config claims" has a per-kit answer. Each kit gets a file of this shape;
 * `forms.test.tsx` is typechecked against each of them.
 */

// Injected per config by vitest.shared.ts.
declare const __MUI_MAJOR__: number;

export const kit = {
  name: `MUI ${__MUI_MAJOR__}`,
  /**
   * Called with a form on screen. The installed major is compared with the one
   * the config asked for, so a broken alias cannot quietly turn the "MUI 7" run
   * into a second MUI 9 run; the class check shows MUI drew what is rendered.
   */
  isWhatRendered: (): boolean =>
    major === __MUI_MAJOR__ && document.querySelector(".MuiSwitch-root") !== null,
};
