import { useSyncExternalStore } from "react";
import type { MouseEvent } from "react";

// Which page the browser is at, and going to another one.
//
// The app has a page for each resource at a path of its own and, one segment
// under it, a page for one of its records: `/tasks`, and `/tasks/42`. Which
// of those a path is, `src/web/App.tsx` reads off the path itself, and that
// much is the browser's History API and nothing more: this file is all of
// it. An app that grows deeper routes, or data loaded per route, has outgrown
// it, and this is the file to replace with a router that does those.
// `src/web/App.tsx` is its only reader: the pages are handed `go` and
// `linkTo` by it, and import nothing from here.
//
// Whatever serves the built app has to answer every path with `index.html`,
// since `/tasks` is a page here and not a file there.

const CHANGED = "popstate";

const subscribe = (changed: () => void): (() => void) => {
  window.addEventListener(CHANGED, changed);

  return () => window.removeEventListener(CHANGED, changed);
};

/** The path the browser is at, kept up to date. */
export const usePath = (): string =>
  useSyncExternalStore(subscribe, () => window.location.pathname);

/** Go to a page of this app without loading the app again. */
export const go = (path: string): void => {
  window.history.pushState(null, "", path);
  // The browser says so when Back is pressed and not when a page is pushed,
  // so whoever is listening is told the same way.
  window.dispatchEvent(new PopStateEvent(CHANGED));
};

/**
 * Leave the app for another site: an identity provider's sign-in page, and
 * nothing else as created. Here, and not written out where it is done, so that
 * there is one place where the app is ever left, and a test can stand in it.
 */
export const leaveFor = (address: string): void => window.location.assign(address);

/**
 * What makes an element a link to a page of this app: somewhere to go for
 * whatever reads `href` (a new tab, a copied address, a screen reader), and a
 * click that goes there without loading the app again.
 */
export const linkTo = (
  path: string,
): Readonly<{ href: string; onClick: (event: MouseEvent<HTMLElement>) => void }> => ({
  href: path,
  onClick: (event) => {
    // A click that asks for a new tab or a new window is the browser's to
    // answer, and it answers with `href`.
    const plain =
      event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

    if (plain) {
      event.preventDefault();
      go(path);
    }
  },
});
