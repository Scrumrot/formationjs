/**
 * What the app was told by whatever serves it, by name: a `<meta>` written
 * into the page as it is sent, from the settings of the process that sends it.
 * It is how one built app is deployed in more than one place.
 *
 * `undefined` where nothing was said. That is every name under `npm run dev`,
 * where Vite serves the page as it is written, so whatever reads a setting
 * here says what it falls back to.
 */
export const served = (name: string): string | undefined =>
  document.querySelector(`meta[name="${name}"]`)?.getAttribute("content") ?? undefined;
