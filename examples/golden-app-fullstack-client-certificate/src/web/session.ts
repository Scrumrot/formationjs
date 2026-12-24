import { useEffect, useMemo, useState } from "react";

import { API_URL } from "./api";
import { callerPath } from "./pages";
import type { Viewer } from "./pages";
import { clock, waitedFor } from "./waited";

// Who is looking, and how the app speaks to the service on their behalf.
//
// Here nobody signs in on a page. Whoever is looking is whoever the browser's
// certificate says (a smart card's, for one), the way formation.config.json
// says the service finds out (`"auth": "client-certificate"`). The browser
// shows the certificate while it connects, to the proxy in front of this app,
// before a line of this file runs. The proxy checks it and tells the service
// whose it was, on every request, and the service's `auth` module is the half
// that reads that.
//
// So there is nothing for the app to send, and nothing for it to keep: no
// token, no password, nothing in the page for a script to take. What is left
// to this file is three things, decided here and nowhere else:
//
//   - Who the viewer is, and the roles they hold, is asked of the service
//     (`/whoami`). The app has no other way to know: a page cannot read the
//     certificate its own connection was made with. The buttons the app
//     offers follow what the service says.
//   - There is no signing out. A page cannot take a certificate back from a
//     connection; the browser stops showing it when it is closed, or when the
//     card is taken out, depending on the browser. So the app offers no
//     button that would only seem to.
//   - There is no signing in from here either, only asking again. Which
//     certificate is shown is settled between the browser and the proxy.
//     Somebody the service does not know is told so, and told what does
//     decide it.
//
// Nothing here is a setting. While developing there is no proxy and no
// certificate: `npm run dev` has the development server say who you are in
// the proxy's place (`vite.config.ts`, `scripts/dev.mjs`).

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
export const SIGNS_IN = true;

/** What this file knows, before it is turned into what the app is told. */
type Held =
  | Readonly<{ kind: "starting"; said?: string }>
  | Readonly<{ kind: "signed-out"; said: string }>
  | Readonly<{ kind: "signed-in"; viewer: Viewer; name: string }>;

/**
 * What is said while the service is waited for (`./waited`). Not that nobody is
 * signed in: that is what is not known yet, and it is the service's to say.
 */
const AWAY: Held = {
  kind: "starting",
  said: "The service is not answering. Waiting for it to be back...",
};

/** Where the service says who it takes a caller to be. */
const WHO = `${API_URL}${callerPath ?? ""}`;

const NO_CERTIFICATE =
  "The service was not told whose certificate this browser connected with, so it does not know who you are. Choose a certificate when the browser asks for one. If it does not ask, close the browser, open it again and come back: a browser asks once and remembers the answer.";

const NO_LONGER =
  "The service no longer knows who you are: a request was refused as nobody's. The certificate may have run out, or the browser may have stopped showing it.";

/**
 * Who the service takes this browser to be: what every route will go by. The
 * request says nothing of who is asking, and has nothing to say. What answers
 * that is in front of the app, on the connection the request travels over.
 *
 * Asked again while the service is away. Nothing is held meanwhile: nobody is
 * taken to be anybody until the service has said so.
 */
const asked = async (waiting: () => void): Promise<Held> => {
  // Never out of a cache: who is looking is the one answer that must be the
  // service's own, now.
  const response = await waitedFor(() => fetch(WHO, { cache: "no-store" }), clock, waiting);

  // Not read: the service answers this route 200 to anyone, so anything else
  // is somebody else's answer, and need not be JSON at all.
  if (!response.ok) {
    return {
      kind: "signed-out",
      said: `The service could not be asked who you are: it answered ${response.status} at ${WHO}. It may not be running, or what stands in front of it may not be passing requests on.`,
    };
  }

  const caller = (await response.json()) as
    | Readonly<{ kind: "anonymous" }>
    | Readonly<{ kind: "identified"; subject: string; roles: readonly string[] }>;

  return caller.kind === "identified"
    ? {
        kind: "signed-in",
        viewer: { kind: "signed-in", subject: caller.subject, roles: caller.roles },
        // The certificate's subject, whole, as the service knows them. It is
        // long, and it is exactly what the roles are written down against, so
        // somebody who is missing a role can read off the bar what to ask for.
        name: caller.subject,
      }
    : { kind: "signed-out", said: NO_CERTIFICATE };
};

/** The same, with a request that went nowhere said as that and not thrown. */
const found = (waiting: () => void): Promise<Held> =>
  asked(waiting).catch((cause: unknown): Held => ({
    kind: "signed-out",
    said: `The service could not be reached to ask who you are (${cause instanceof Error ? cause.message : String(cause)}).`,
  }));

/** The session, for the component at the top of the app. */
export const useSession = (): Session => {
  const [held, setHeld] = useState<Held>({ kind: "starting" });
  // Counts the times the service has been asked on request: a new number is
  // what makes the effect below ask again.
  const [asking, setAsking] = useState(0);

  useEffect(() => {
    const leaving = new AbortController();

    // Asked twice while developing, where React draws a component twice. It
    // is a question, and asking it again changes nothing.
    void found(() => (leaving.signal.aborted ? undefined : setHeld(AWAY))).then((answer) =>
      leaving.signal.aborted ? undefined : setHeld(answer),
    );

    return () => leaving.abort();
  }, [asking]);

  // The same function for as long as the app is drawn: a page takes a new one
  // as a reason to load its list again.
  const send = useMemo<typeof fetch>(
    () => async (input, init) => {
      const response = await fetch(input, init);

      // From any route, whichever page asked: the service does not know who
      // this is any more. The page's own answer still reaches it; the app as
      // a whole goes back to finding out who is looking.
      if (response.status === 401) setHeld({ kind: "signed-out", said: NO_LONGER });

      return response;
    },
    [],
  );

  // All a page can do: ask the service again. Which certificate the browser
  // shows is not this app's to change.
  const signIn = (): void => {
    setHeld({ kind: "starting" });
    setAsking((times) => times + 1);
  };

  switch (held.kind) {
    case "starting":
      return held;
    case "signed-out":
      return { ...held, signIn };
    case "signed-in":
      return { kind: "ready", viewer: held.viewer, fetch: send, name: held.name };
  }
};
