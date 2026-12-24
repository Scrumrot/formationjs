import type { Viewer } from "./pages";

// Who is looking, and how the app speaks to the service on their behalf.
//
// As created, nobody signs in: formation.config.json says `"auth": "none"`,
// every route is open, and every request is sent as it is. This file is where
// that changes. Whatever signing in comes to here (a redirect to an identity
// provider, a certificate the browser already holds), the rest of the app
// knows only what `Session` says: whether somebody is looking yet, who the
// service knows them as, the roles they hold, and what to send requests with.
//
// It is the one place a request goes out through, so it is also the one place
// to see a refusal that is about the session and not about a page: a 401 from
// any route means the sign-in has run out, whichever page happened to ask.
//
// Change it together with the service's half, its `auth` module. The two have
// to agree, and the app says so on the page when they do not (see `SIGNS_IN`).

export type Session =
  /** Finding out who is looking. Nothing else is drawn until it is known. */
  | Readonly<{
      kind: "starting";
      /** What is being waited for, where that is more than an answer on its way. */
      said?: string;
    }>
  /** Nobody is signed in, and the app is of no use until somebody is. */
  | Readonly<{
      kind: "signed-out";
      signIn: () => void;
      /** Why, where there is something to say: the last sign-in ran out, or failed. */
      said?: string;
    }>
  /** The app can be used. */
  | Readonly<{
      kind: "ready";
      viewer: Viewer;
      /** What every page sends its requests with. */
      fetch: typeof fetch;
      /** Who is signed in, as they would know themselves. Absent where nobody signs in. */
      name?: string;
      /** Absent where nobody signs in: there is nothing to sign out of. */
      signOut?: () => void;
    }>;

/**
 * Whether this file signs anybody in. Held against what formation.config.json
 * says of the service (`authentication`, in `./pages`): routes that ask who is
 * calling, behind an app that tells them nothing, answer 401 to every request,
 * and the app says that outright instead of drawing pages that cannot load.
 */
export const SIGNS_IN = false;

const OPEN: Session = {
  kind: "ready",
  viewer: { kind: "anonymous" },
  // Called as a function of its own and not as a method of whatever holds it:
  // a browser's `fetch` refuses to be called any other way.
  fetch: (input, init) => fetch(input, init),
};

/** The session, for the component at the top of the app. */
export const useSession = (): Session => OPEN;
