import { createHash, randomBytes } from "node:crypto";

// How an agent says who it is, against the provider this project develops with
// (`dev/identity.ts`). It fills in the sign-in page as a person would, because
// that is the one way in the provider has.
//
// Formation gap: that provider gives no token for a client's own credentials,
// which is how a program signs in at a real one (`client_credentials`). Against
// a real provider `tokenFor` is one request with a secret, and nothing else in
// this folder changes.

export type SignIn = Readonly<{
  /** The provider's address: `http://localhost:9090`. */
  issuer: string;
  /** The name it signs in by, which is the author of everything it writes. */
  name: string;
  /** The role it asks for: `agent` unless a test stands in for a person. */
  role?: string;
}>;

/** Sent back to by the provider and never opened: the code is read off the address. */
const REDIRECT = "http://localhost/agent";
const CLIENT = "agents";

/**
 * An access token for an agent of that name, or `undefined` where the provider
 * answers and gives none. One that cannot be reached is thrown, as `fetch` does.
 */
const tokenFor = async ({ issuer, name, role = "agent" }: SignIn): Promise<string | undefined> => {
  const verifier = randomBytes(32).toString("base64url");
  const answered = await fetch(`${issuer}/authorize`, {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({
      client_id: CLIENT,
      redirect_uri: REDIRECT,
      response_type: "code",
      scope: "openid",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      sub: name,
      roles: role,
    }),
  });
  const code = URL.parse(answered.headers.get("location") ?? "")?.searchParams.get("code");
  const redeemed = await fetch(`${issuer}/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: code ?? "",
      client_id: CLIENT,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
    }),
  });

  if (!redeemed.ok) return undefined;

  const { access_token: token } = (await redeemed.json()) as Readonly<{ access_token?: string }>;

  return token;
};

/**
 * Signs in, and answers with a `fetch` that sends every request as that agent.
 * It is what each generated client is handed.
 *
 * Where the token is no longer taken it signs in again and asks once more. The
 * new token is for that one request and is not kept: a sign-in here is two
 * requests to this machine, and keeping it would be state to hold.
 *
 * It throws where the first sign-in is refused, since an agent that cannot sign
 * in has nothing to go on with. Where a later one is, the service's own 401 is
 * passed on, and the client says `unauthenticated`, which stops the agent. A
 * throw there would read as a service that cannot be reached, and be waited out
 * for ever.
 */
export const signedIn = async (who: SignIn): Promise<typeof fetch> => {
  const token = await tokenFor(who);

  if (token === undefined) throw new Error(`${who.name} could not sign in at ${who.issuer}.`);

  const send = (held: string, ...[input, init]: Parameters<typeof fetch>): Promise<Response> => {
    const headers = new Headers(init?.headers);

    headers.set("authorization", `Bearer ${held}`);

    return fetch(input, { ...init, headers });
  };

  return async (input, init) => {
    const response = await send(token, input, init);

    if (response.status !== 401) return response;

    const next = await tokenFor(who);

    return next === undefined ? response : send(next, input, init);
  };
};
