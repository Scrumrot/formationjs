import * as oauth from "oauth4webapi";
import { useEffect, useMemo, useState } from "react";

import { API_URL } from "./api";
import { callerPath } from "./pages";
import type { Viewer } from "./pages";
import { leaveFor } from "./router";
import { served } from "./served";
import { clock, waitedFor } from "./waited";

// Who is looking, and how the app speaks to the service on their behalf.
//
// Here somebody signs in at an identity provider (OpenID Connect), the way
// formation.config.json says the service checks them (`"auth": "oidc"`). The
// app never sees a password or a smart card: it sends the browser to the
// provider, which does whatever signing in takes there, and gets back a token
// to send with each request. The service's `auth` module is the half that
// checks that token.
//
// The rest of the app knows only what `Session` says. Three things are decided
// in this file and nowhere else:
//
//   - The flow is the authorization code flow with PKCE, as a public client:
//     the app holds no secret, because a browser cannot keep one.
//   - The token is kept in memory and nowhere else. Not in `localStorage`,
//     where any script on the page could read it for as long as it is good.
//     So loading the app again means asking the provider again, which answers
//     at once while its own sign-in still holds.
//   - Who the viewer is, and the roles they hold, is asked of the service
//     (`/whoami`) and not read out of the token. The service is the one that
//     decides, and the buttons the app offers follow what it says.
//
// The settings. Deployed, the app is told them by what serves it, from that
// process's own settings (see `./served.ts`), so one build goes anywhere.
// Under `npm run dev` nothing tells it, and it reads what it was built with:
// the same names with `VITE_` before them, which `npm run dev` sets for the
// provider it starts.
//
//   OIDC_ISSUER     required. The provider, exactly as the service is told it.
//   OIDC_CLIENT_ID  required. The name this app goes by at the provider: a
//                   public client, with this app's address as a redirect URI.
//   OIDC_SCOPE      optional. What to ask for. Default `openid`.
//
// The provider has to send the browser back to this app's own address (its
// origin, with `/`), so that is the redirect URI to register there.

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
 * says of the service (`authentication`, in `./pages`): see `App`.
 */
export const SIGNS_IN = true;

const ISSUER: string = served("oidc-issuer") ?? import.meta.env["VITE_OIDC_ISSUER"] ?? "";
const CLIENT_ID: string = served("oidc-client-id") ?? import.meta.env["VITE_OIDC_CLIENT_ID"] ?? "";
const SCOPE: string = served("oidc-scope") ?? import.meta.env["VITE_OIDC_SCOPE"] ?? "openid";

/** What is said to somebody whose sign-in the service stopped accepting while they worked. */
const RAN_OUT = "Your sign-in has run out.";

/** Where a sign-in under way is kept while the browser is at the provider: this tab's own storage. */
const UNDER_WAY = "sign-in";

/**
 * That somebody was signed in, in this tab. It is what lets a reload ask the
 * provider again without a click, and it is not a credential: it says only
 * that asking is worth it.
 */
const WAS_SIGNED_IN = "signed-in";

/** What has to be remembered across the trip to the provider and back. */
type UnderWay = Readonly<{
  verifier: string;
  state: string;
  nonce: string;
  /** Where in the app the viewer was, to be put back there. */
  back: string;
}>;

type Held =
  | Readonly<{ kind: "starting"; said?: string }>
  | Readonly<{ kind: "signed-out"; said?: string }>
  | Readonly<{ kind: "signed-in"; token: string; viewer: Viewer; name: string }>;

/**
 * What is said while the service is waited for (`./waited`). Not that nobody is
 * signed in: that is what is not known yet, and it is the service's to say.
 */
const AWAY: Held = {
  kind: "starting",
  said: "The service is not answering. Waiting for it to be back...",
};

const signedOut = (said?: string): Held => ({
  kind: "signed-out",
  ...(said === undefined ? {} : { said }),
});

/** The app's own address at the provider: where it is sent back to. */
const redirectUri = (): string => `${window.location.origin}/`;

const client = (): oauth.Client => ({ client_id: CLIENT_ID });

/**
 * A provider on this machine may be asked over plain HTTP, which is how one is
 * run while developing. Any other has to be HTTPS, and the library refuses one
 * that is not.
 */
const overHttp = (issuer: URL): Readonly<Record<symbol, boolean>> =>
  issuer.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(issuer.hostname)
    ? { [oauth.allowInsecureRequests]: true }
    : {};

type Provider = Readonly<{ server: oauth.AuthorizationServer; issuer: URL }>;

/** The provider's own account of itself: where to send a browser, where to take a code. */
const provider = async (): Promise<Provider> => {
  const issuer = new URL(ISSUER);
  const response = await oauth.discoveryRequest(issuer, overHttp(issuer));

  return { server: await oauth.processDiscoveryResponse(issuer, response), issuer };
};

/** Sends the browser to the provider. It comes back to `finish`. */
const begin = async (): Promise<void> => {
  const { server } = await provider();
  const verifier = oauth.generateRandomCodeVerifier();
  const underWay: UnderWay = {
    verifier,
    state: oauth.generateRandomState(),
    nonce: oauth.generateRandomNonce(),
    back: `${window.location.pathname}${window.location.search}`,
  };
  const at = new URL(server.authorization_endpoint ?? "");

  Object.entries({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPE,
    state: underWay.state,
    nonce: underWay.nonce,
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
  }).forEach(([name, value]) => at.searchParams.set(name, value));

  window.sessionStorage.setItem(UNDER_WAY, JSON.stringify(underWay));
  // Taken back the moment it is used, so that a provider that sends the
  // browser straight back with a refusal does not start this again, for ever.
  window.sessionStorage.removeItem(WAS_SIGNED_IN);
  leaveFor(at.href);
};

/** What came of asking the service who a token's holder is. */
type Asked =
  | Readonly<{ kind: "answered"; viewer: Viewer }>
  /** Something answered, and not with that: the service is not up, or what stands in front of it spoke for it. */
  | Readonly<{ kind: "unanswered"; status: number }>;

/**
 * Who the service takes the holder of a token to be: what every route will go by.
 *
 * Asked again while the service is away, since the token is good all the same
 * and there is no other way to have the answer. The token is all that is held
 * meanwhile: nobody is taken to be anybody until the service has said so.
 */
const asked = async (token: string, waiting: () => void): Promise<Asked> => {
  const response = await waitedFor(
    () =>
      fetch(`${API_URL}${callerPath ?? ""}`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    clock,
    waiting,
  );

  // Not read: the service answers this route 200 to anyone, so anything else
  // is somebody else's answer, and need not be JSON at all.
  if (!response.ok) return { kind: "unanswered", status: response.status };

  const caller = (await response.json()) as
    | Readonly<{ kind: "anonymous" }>
    | Readonly<{ kind: "identified"; subject: string; roles: readonly string[] }>;

  return {
    kind: "answered",
    viewer:
      caller.kind === "identified"
        ? { kind: "signed-in", subject: caller.subject, roles: caller.roles }
        : { kind: "anonymous" },
  };
};

/** What the provider said went wrong, in its words where it gave any. */
const reason = (cause: unknown): string =>
  cause instanceof oauth.AuthorizationResponseError || cause instanceof oauth.ResponseBodyError
    ? (cause.error_description ?? cause.error)
    : cause instanceof Error
      ? cause.message
      : String(cause);

/** The browser is back from the provider with an answer in its address. */
const finish = async (underWay: UnderWay, waiting: () => void): Promise<Held> => {
  const here = new URL(window.location.href);

  // The answer is read once and is not left in the address bar, where a
  // reload would offer the provider a code it has already taken.
  window.sessionStorage.removeItem(UNDER_WAY);
  window.history.replaceState(null, "", underWay.back);
  window.dispatchEvent(new PopStateEvent("popstate"));

  try {
    const { server, issuer } = await provider();
    const answer = oauth.validateAuthResponse(server, client(), here, underWay.state);
    const response = await oauth.authorizationCodeGrantRequest(
      server,
      client(),
      oauth.None(),
      answer,
      redirectUri(),
      underWay.verifier,
      overHttp(issuer),
    );
    const tokens = await oauth.processAuthorizationCodeResponse(server, client(), response, {
      expectedNonce: underWay.nonce,
    });
    const claims = oauth.getValidatedIdTokenClaims(tokens);
    const who = await asked(tokens.access_token, waiting);

    // Said apart from the case below: nothing is wrong with the sign-in, and
    // nothing about a provider is worth looking into.
    if (who.kind === "unanswered") {
      return signedOut(
        `You signed in, and the service could not be asked who you are: it answered ${who.status} at ${API_URL}${callerPath ?? ""}. It may not be running.`,
      );
    }

    const { viewer } = who;

    // The provider signed somebody in and the service does not know them: the
    // two halves disagree about which provider, or whom its tokens are for.
    // Said as that, since signing in again would end here again.
    if (viewer.kind !== "signed-in") {
      return signedOut(
        "You signed in, and the service did not accept it. Its OIDC_ISSUER, OIDC_AUDIENCE and OIDC_JWKS_URL have to match the provider this app sent you to.",
      );
    }

    window.sessionStorage.setItem(WAS_SIGNED_IN, "yes");

    return {
      kind: "signed-in",
      token: tokens.access_token,
      viewer,
      name:
        typeof claims?.["name"] === "string"
          ? claims["name"]
          : typeof claims?.["preferred_username"] === "string"
            ? claims["preferred_username"]
            : (claims?.sub ?? ""),
    };
  } catch (cause) {
    return signedOut(`Signing in did not work: ${reason(cause)}`);
  }
};

/** A sign-in under way, as this tab kept it, or `undefined` where there is none to read. */
const underWayNow = (): UnderWay | undefined => {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(UNDER_WAY) ?? "null") as unknown;

    return typeof kept === "object" && kept !== null ? (kept as UnderWay) : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Where the app stands when it is loaded: back from the provider, or signed in
 * a moment ago and so worth asking the provider again, or signed out.
 */
const resume = async (waiting: () => void): Promise<Held> => {
  if (ISSUER === "" || CLIENT_ID === "") {
    return signedOut(
      "This app has not been told where to send you to sign in. Where it is served, that is OIDC_ISSUER and OIDC_CLIENT_ID.",
    );
  }

  const underWay = underWayNow();
  const query = new URLSearchParams(window.location.search);

  if (underWay !== undefined && (query.has("code") || query.has("error"))) {
    return finish(underWay, waiting);
  }

  if (window.sessionStorage.getItem(WAS_SIGNED_IN) !== null) {
    await begin();

    // The browser is leaving. Nothing is drawn in the meantime.
    return { kind: "starting" };
  }

  return signedOut();
};

/**
 * Found out once, when the app is loaded, however many times a component asks:
 * a code is good once, and React draws a component twice while developing.
 */
const resumed = ((): Readonly<{ found: Promise<Held>; away: AbortSignal }> => {
  // A thing that happens once and stays so, which a component that is drawn
  // after it happened can still read.
  const away = new AbortController();

  return {
    found: resume(() => away.abort()).catch((cause: unknown) =>
      signedOut(`Signing in did not work: ${reason(cause)}`),
    ),
    away: away.signal,
  };
})();

/** The session, for the component at the top of the app. */
export const useSession = (): Session => {
  const [held, setHeld] = useState<Held>({ kind: "starting" });

  useEffect(() => {
    const leaving = new AbortController();

    // Only over "starting": what was found is never put back to a wait.
    const wait = (): void => setHeld((now) => (now.kind === "starting" ? AWAY : now));

    if (resumed.away.aborted) wait();
    resumed.away.addEventListener("abort", wait, { signal: leaving.signal });
    void resumed.found.then((found) => (leaving.signal.aborted ? undefined : setHeld(found)));

    return () => leaving.abort();
  }, []);

  const token = held.kind === "signed-in" ? held.token : undefined;
  // The same function for as long as the token is: a page takes a new one as
  // a reason to load its list again.
  const send = useMemo<typeof fetch>(
    () => async (input, init) => {
      const headers = new Headers(init?.headers);

      headers.set("authorization", `Bearer ${token ?? ""}`);

      const response = await fetch(input, { ...init, headers });

      // From any route, whichever page asked: the service no longer takes this
      // token. The page's own answer still reaches it; the app as a whole
      // goes back to asking who is looking.
      if (response.status === 401) {
        window.sessionStorage.removeItem(WAS_SIGNED_IN);
        setHeld(signedOut(RAN_OUT));
      }

      return response;
    },
    [token],
  );

  const signIn = (): void => {
    void begin().catch((cause: unknown) =>
      setHeld(signedOut(`Signing in did not work: ${reason(cause)}`)),
    );
  };

  const signOut = (): void => {
    window.sessionStorage.removeItem(WAS_SIGNED_IN);
    setHeld(signedOut());
    // The provider's own sign-in is ended too, where it says how: without
    // that, Sign in would answer at once as the same person.
    void provider().then(
      ({ server }) => {
        if (server.end_session_endpoint !== undefined) {
          const at = new URL(server.end_session_endpoint);

          at.searchParams.set("client_id", CLIENT_ID);
          at.searchParams.set("post_logout_redirect_uri", redirectUri());
          leaveFor(at.href);
        }
      },
      () => undefined,
    );
  };

  switch (held.kind) {
    case "starting":
      return held;
    case "signed-out":
      return { ...held, signIn };
    case "signed-in":
      return { kind: "ready", viewer: held.viewer, fetch: send, name: held.name, signOut };
  }
};
