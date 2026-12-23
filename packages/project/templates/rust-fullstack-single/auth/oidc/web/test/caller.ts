import { createHash, randomBytes } from "node:crypto";

import { onTestFinished } from "vitest";

import { identityProvider } from "../dev/identity";
import type { IdentityProvider } from "../dev/identity";
import type { Viewer } from "../src/web/pages";

// Who the tests of the app call the project's service as, and what the
// service has to be told to know them (`./service.ts` starts it with that).
//
// This project's service checks tokens (`"auth": "oidc"`, in
// formation.config.json): every request carries one an identity provider
// signed, and the service believes it by the keys that provider publishes,
// which it fetches over HTTP from where it is told they are (`src/auth.rs`).
// So a test needs a provider, and has one: the one this project develops
// against (`dev/identity.ts`), started on a port of its own for the test,
// with keys it made as it started. The service is told that provider and no
// other, and a test that is somebody signs in there as the app does and
// sends the token it was handed.
//
// The service does not start without the three settings below, and says
// which it missed: a test that starts it with nothing fails with that
// sentence, and not with every request answered as nobody's. The provider
// is on this machine, which is the one place the service fetches keys from
// over plain http:// with nothing more said (`OIDC_JWKS_UNENCRYPTED` is for
// a provider on another machine, and is refused beside this one).
//
// It is the one file here that is written for the way this project asks who
// is calling. Change `"auth"` in the config, and this is the file to change
// with it.

export type Caller = Readonly<{
  /** What the service is started with so that it can know them: settings, by name. */
  settings: Readonly<Record<string, string>>;
  /** Who the app is told is looking. */
  viewer: Viewer;
  /** Sends a request as them. */
  fetch: typeof fetch;
}>;

/**
 * The name the service goes by at the provider, which its tokens have to be
 * meant for. A name of its own, and not the app's: a token meant for the app
 * is not one the service is called with.
 */
export const AUDIENCE = "this-api";

/** The name the app goes by there: a public client. */
export const CLIENT_ID = "web";

/** Somebody to sign in as. The provider asks for a name and believes it. */
export const SOMEBODY = "a developer";

/** Where the provider sends a browser back to: the app, on this machine, which is the only place it will. */
const BACK = "http://localhost:5173/";

/**
 * What the service is started with to believe one provider's tokens: the
 * three settings it does not start without, and nothing more. So the roles
 * are read where a service that is told nothing reads them, and the provider
 * has to have put them there.
 */
export const toldOf = (
  provider: IdentityProvider,
  audience: string = AUDIENCE,
): Readonly<Record<string, string>> => ({
  OIDC_ISSUER: provider.issuer,
  OIDC_AUDIENCE: audience,
  OIDC_JWKS_URL: provider.jwks,
});

/** What a provider hands an application that signed somebody in. */
export type Tokens = Readonly<{
  /** For calling the service with. */
  access_token: string;
  /** For the application alone: the provider's word to it of who signed in. */
  id_token: string;
}>;

/**
 * Signs somebody in at the provider the way the app does, without a browser:
 * its form answered as a person would, and the code it gives redeemed by
 * whoever asked for it (PKCE). Answers with both tokens.
 */
export const signedIn = async (
  provider: IdentityProvider,
  who: Readonly<{ sub: string; roles: readonly string[] }>,
): Promise<Tokens> => {
  // Made for this one sign-in, as the app makes one, and gone with it.
  const verifier = randomBytes(32).toString("base64url");
  const answered = await fetch(`${provider.issuer}/authorize`, {
    method: "POST",
    body: new URLSearchParams([
      ["client_id", CLIENT_ID],
      ["response_type", "code"],
      ["redirect_uri", BACK],
      ["scope", "openid"],
      ["code_challenge", createHash("sha256").update(verifier).digest("base64url")],
      ["code_challenge_method", "S256"],
      ["sub", who.sub],
      ...who.roles.map((role) => ["role", role]),
    ]),
    redirect: "manual",
  });
  const code = URL.parse(answered.headers.get("location") ?? "")?.searchParams.get("code");

  if (code === null || code === undefined) {
    throw new Error(
      `The provider to develop against gave no code to sign in with: it answered ${answered.status} (dev/identity.ts).`,
    );
  }

  const redeemed = await fetch(`${provider.issuer}/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: CLIENT_ID,
      redirect_uri: BACK,
      code_verifier: verifier,
    }),
  });

  if (!redeemed.ok) {
    throw new Error(
      `The provider to develop against took no code for tokens: it answered ${redeemed.status} (dev/identity.ts).`,
    );
  }

  return (await redeemed.json()) as Tokens;
};

/**
 * Somebody signed in, holding every role the project's rules name (`roles`),
 * so that what the tests of the app are about is the app and not who was let
 * in: a provider started for the test that is running and stopped with it,
 * the service told to believe that one, and each request sent with the token
 * the provider handed over for calling a service.
 */
export const caller = async (roles: readonly string[]): Promise<Caller> => {
  const provider = await identityProvider({ port: 0, audience: AUDIENCE, roles, lifetime: 600 });

  onTestFinished(() => provider.close());

  const { access_token: token } = await signedIn(provider, { sub: SOMEBODY, roles });

  return {
    settings: toldOf(provider),
    viewer: { kind: "signed-in", subject: SOMEBODY, roles },
    // As `src/web/session.ts` sends one: the token written over whatever was
    // there under the same name.
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);

      headers.set("authorization", `Bearer ${token}`);

      return fetch(input, { ...init, headers });
    },
  };
};
