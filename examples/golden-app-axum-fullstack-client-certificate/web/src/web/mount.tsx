import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

import { Crashed } from "./Crashed";

/**
 * Puts the app on the page, with something to show if it falls over.
 *
 * When a component throws and nothing catches it, React takes the whole app
 * off the page and leaves it blank. It says so here first, and what is drawn
 * in the app's place is said here too. Apart from `main.tsx` so that a test
 * can do the same to an element of its own.
 */
export const mount = (container: Element, app: ReactNode): Root => {
  const root: Root = createRoot(container, {
    onUncaughtError: (error) => root.render(<Crashed error={error} />),
  });

  root.render(app);

  return root;
};
