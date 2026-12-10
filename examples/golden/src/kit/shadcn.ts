/**
 * What the specs need to know about the UI kit when it is shadcn/ui. Same
 * shape as the MUI file beside it; see that file for why this layer exists.
 */
export const kit = {
  name: "shadcn/ui",
  /**
   * Called with a form on screen. shadcn has no version to compare: its
   * components are the files in src/components/ui, and each marks what it
   * renders with `data-slot`. Finding those marks shows the generated forms
   * were drawn by them, and not by a stale alias onto another target's tree.
   */
  isWhatRendered: (): boolean =>
    document.querySelector('[data-slot="field"]') !== null &&
    document.querySelector('[data-slot="switch"]') !== null,
};
