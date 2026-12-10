/**
 * The browser APIs Radix calls that jsdom does not implement. Loaded for the
 * shadcn target only (see vitest.shared.ts).
 *
 * Each is a no-op or a constant, which is honest here: they report layout and
 * pointer capture, jsdom has neither, and no spec asserts on either. Without
 * them a Radix select throws the moment its trigger is pressed.
 */

// Radix's select asks whether the pointer is captured before it opens, and
// releases the capture as it does.
Element.prototype.hasPointerCapture = (): boolean => false;
Element.prototype.setPointerCapture = (): void => undefined;
Element.prototype.releasePointerCapture = (): void => undefined;

// The open menu scrolls its selected item into view.
Element.prototype.scrollIntoView = (): void => undefined;

// Radix measures a switch's thumb and a select's trigger with ResizeObserver.
// Nothing here ever resizes, so an observer that never reports is exact.
// A plain function, not an arrow: Radix calls it with `new`, and a constructor
// that returns an object hands that object back.
globalThis.ResizeObserver = function () {
  return {
    observe: (): void => undefined,
    unobserve: (): void => undefined,
    disconnect: (): void => undefined,
  };
} as unknown as typeof ResizeObserver;
