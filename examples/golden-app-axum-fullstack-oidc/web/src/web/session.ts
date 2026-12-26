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
// The rest of the app knows only what `Session` says. Four things are decided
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
//   - Signing out signs out every tab of the app in this browser. Each tab
//     holds a token of its own, in memory, and the provider is asked to
//     forget who signed in only once: a tab that was not told would go on
//     showing its pages to whoever comes to this machine next, for as long as
//     its token is good. A tab that is loaded is told. One that is at the
//     provider, or on its way there or back, reads when the sign-out was and
//     does not finish a sign-in begun before it. What is not undone is the
//     token itself: the service takes it until it runs out.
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

/**
 * Where the app's tabs tell each other of a sign-out. Only tabs of this
 * browser, at this app's own address, can say anything there or hear it, and
 * all there is to say is that one signed out: never who, and never a token.
 */
const SIGN_OUTS = "sign-outs";

/** What is said to somebody who signed out in another tab of the app. */
const ELSEWHERE = "You signed out in another tab.";

/**
 * When somebody last signed out of the app in this browser, where every tab
 * of it can read: a moment, and nothing about who. Telling the other tabs
 * reaches the ones that are loaded. One that was on its way to the provider
 * or back from it was not there to be told, and reads it here instead.
 */
const SIGNED_OUT_AT = "signed-out-at";

/** When this page was loaded. Nothing it holds is from before that. */
const LOADED = Date.now();

/** Whether somebody signed out of the app, in any tab, at a moment or after it. */
const signedOutSince = (moment: number): boolean => {
  try {
    // Nothing kept, or something that is no number, is `NaN`, which is not
    // after anything.
    return Number(window.localStorage.getItem(SIGNED_OUT_AT) ?? Number.NaN) >= moment;
  } catch {
    // A browser that keeps nothing for this page kept no sign-out either.
    return false;
  }
};

/**
 * Set once this page's sign-in is over: signed out here or in another tab, or
 * no longer taken by the service. It stays so for as long as the page is
 * loaded, since signing in again loads the page again. `resumed` goes on
 * holding the token it found, so this is what keeps a component that is drawn
 * later from taking that token up.
 */
const ended = new AbortController();

/** Ends this page's sign-in, with what to say about it where there is something. */
const end = (said?: string): void => ended.abort(said);

/** What has to be remembered across the trip to the provider and back. */
type UnderWay = Readonly<{
  verifier: string;
  state: string;
  nonce: string;
  /** Where in the app the viewer was, to be put back there. */
  back: string;
  /** When the trip began. A sign-out after that, in any tab, ends it. */
  began: number;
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

/**
 * What this page holds once its sign-in is over, or `undefined` while it is
 * not. A sign-out this page was not told of (it was not being shown) is read
 * from what the browser kept.
 */
const over = (): Held | undefined =>
  ended.signal.aborted
    ? // `abort()` with nothing to say gives an error as the reason.
      signedOut(typeof ended.signal.reason === "string" ? ended.signal.reason : undefined)
    : signedOutSince(LOADED)
      ? signedOut(ELSEWHERE)
      : undefined;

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

/**
 * Sends the browser to the provider, which comes back to `finish`. Or does
 * not, where somebody signed out in another tab while the provider was being
 * asked where to go: the provider may not have been told yet, and would sign
 * this tab in again as the person who just left.
 */
const begin = async (): Promise<"leaving" | "signed-out-meanwhile"> => {
  const began = Date.now();
  const { server } = await provider();
  const verifier = oauth.generateRandomCodeVerifier();
  const underWay: UnderWay = {
    verifier,
    state: oauth.generateRandomState(),
    nonce: oauth.generateRandomNonce(),
    back: `${window.location.pathname}${window.location.search}`,
    began,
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

  // Taken back the moment it is used, so that a provider that sends the
  // browser straight back with a refusal does not start this again, for ever.
  window.sessionStorage.removeItem(WAS_SIGNED_IN);

  if (signedOutSince(began)) return "signed-out-meanwhile";

  window.sessionStorage.setItem(UNDER_WAY, JSON.stringify(underWay));
  leaveFor(at.href);

  return "leaving";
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

  // A trip this tab kept before it wrote down when one began is taken as
  // older than any sign-out there has been: asked to sign in once more, and
  // never signed in over a sign-out.
  const began = typeof underWay.began === "number" ? underWay.began : 0;

  // Somebody signed out in another tab while this one was at the provider,
  // which had not been told yet and so sent it back with a code. The code is
  // not spent.
  if (signedOutSince(began)) return signedOut(ELSEWHERE);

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

    // Asked again, since the provider and the service were both waited for.
    if (signedOutSince(began)) return signedOut(ELSEWHERE);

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
    // Leaving, and nothing is drawn in the meantime. Or not.
    return (await begin()) === "leaving" ? { kind: "starting" } : signedOut(ELSEWHERE);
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

/**
 * Keeps when somebody signed out. A browser that has no room for it, or keeps
 * nothing for this page, is no reason to leave them signed in here: the tabs
 * that are loaded are told all the same.
 */
const keepSignOut = (): void => {
  try {
    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now()));
  } catch {
    // Nothing else holds it. The provider is still asked to forget them.
  }
};

/**
 * Forgets a sign-out dated later than now. None is: the clock was ahead when
 * it was kept and has been put right since, and until the clock caught up
 * with it nobody could sign in here, nor work out why. Only for somebody who
 * presses Sign in, which they did after that sign-out, whatever the clock
 * says.
 */
const forgetLaterSignOut = (): void => {
  try {
    if (Number(window.localStorage.getItem(SIGNED_OUT_AT) ?? Number.NaN) > Date.now()) {
      window.localStorage.removeItem(SIGNED_OUT_AT);
    }
  } catch {
    // A browser that keeps nothing for this page kept no sign-out to forget.
  }
};

/** Tells the app's other tabs that somebody signed out. This one knows. */
const tellOtherTabs = (): void => {
  const others = new BroadcastChannel(SIGN_OUTS);

  others.postMessage("signed-out");
  others.close();
};

/** The session, for the component at the top of the app. */
export const useSession = (): Session => {
  const [held, setHeld] = useState<Held>({ kind: "starting" });

  useEffect(() => {
    const leaving = new AbortController();

    // Only over "starting": what was found is never put back to a wait.
    const wait = (): void => setHeld((now) => (now.kind === "starting" ? AWAY : now));

    if (resumed.away.aborted) wait();
    resumed.away.addEventListener("abort", wait, { signal: leaving.signal });

    const others = new BroadcastChannel(SIGN_OUTS);

    // Whatever ended the sign-in, here or in another tab.
    const stop = (): void => {
      // Forgotten as well, or loading this tab again would go to the provider
      // to sign in by itself.
      window.sessionStorage.removeItem(WAS_SIGNED_IN);
      // A tab where nobody is signed in has nothing to be told.
      setHeld((now) => (now.kind === "signed-out" ? now : (over() ?? now)));
    };

    ended.signal.addEventListener("abort", stop, { signal: leaving.signal });
    // The tab that signed out hears itself here, and has ended already.
    others.addEventListener("message", () => end(ELSEWHERE));
    // A page the browser kept whole while another was looked at, and puts back
    // as it was, was told nothing in between.
    window.addEventListener(
      "pageshow",
      (shown) => {
        if (shown.persisted && signedOutSince(LOADED)) end(ELSEWHERE);
      },
      { signal: leaving.signal },
    );

    void resumed.found.then((found) => {
      if (leaving.signal.aborted) return;

      const now = found.kind === "signed-in" ? over() : undefined;

      // Somebody signed out while this tab was still being signed in, or
      // before this component was drawn. The token found is from before that,
      // and is not used.
      if (now === undefined) setHeld(found);
      else {
        window.sessionStorage.removeItem(WAS_SIGNED_IN);
        setHeld(now);
      }
    });

    return () => {
      leaving.abort();
      others.close();
    };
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
        // Drawn by what listens for the end, as a sign-out is.
        end(RAN_OUT);
      }

      return response;
    },
    [token],
  );

  const signIn = (): void => {
    forgetLaterSignOut();
    void begin().then(
      (went) => (went === "leaving" ? undefined : setHeld(signedOut(ELSEWHERE))),
      (cause: unknown) => setHeld(signedOut(`Signing in did not work: ${reason(cause)}`)),
    );
  };

  const signOut = (): void => {
    window.sessionStorage.removeItem(WAS_SIGNED_IN);
    // Kept first, for the tabs that are not there to be told.
    keepSignOut();
    // Drawn by what listens for the end, with nothing to say about it.
    end();
    tellOtherTabs();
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
