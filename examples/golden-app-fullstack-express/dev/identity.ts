import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";
import type { KeyObject } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { text as wholeOf } from "node:stream/consumers";

import type { DevClient } from "./clients";

// An identity provider to develop against: enough of OpenID Connect for this
// project's two halves to sign somebody in on one machine, with nothing
// installed and nobody's real account.
//
// NOT FOR ANYTHING BUT DEVELOPMENT. It asks for no password. Whoever opens its
// page says who they are and which roles they hold, and is believed. That is
// the point of it: trying the app as a maintainer, then as somebody with no
// role at all, takes two clicks. It is also why it must never be reachable by
// anyone else, and it does what it can about that itself: it listens on this
// machine only, and it sends a browser back only to an address on this
// machine.
//
// What it does is what a real provider does, as far as the app and the service
// can tell, so that nothing in `src/web/session.ts` or the service's `auth`
// module is written for it:
//
//   /.well-known/openid-configuration   where everything else is
//   /authorize                          the page that asks who you are
//   /token                              a code, exchanged for tokens (with PKCE)
//   /jwks                               the keys its tokens are signed with
//   /logout                             forgets who you said you were
//
// A program with nobody at a browser signs in at `/token` alone, with a name and
// a secret, if the project's `dev.env` names it (`./clients.ts`). As created it
// names none, and `/token` then takes a code and nothing else.
//
// It keeps nothing. A code, and the cookie that remembers who signed in, are
// each a signed statement it can check when it is handed back, so there is no
// table of sessions to hold. Its keys are made when it starts: every token it
// ever signed stops being good when it stops.

export type IdentitySettings = Readonly<{
  /** The port to listen on. 0 for any that is free. */
  port: number;
  /**
   * What it listens at and calls itself by. `localhost` where it is not said.
   * The number is for whatever has to know which of this machine's two
   * loopback addresses it is on. Both are this machine alone. Any other is
   * refused when it is started, since what runs this checks no types.
   */
  host?: "localhost" | "127.0.0.1";
  /** Who its access tokens are meant for (`aud`): what the service is told as `OIDC_AUDIENCE`. */
  audience: string;
  /** The roles its page offers. Any others can be typed in. */
  roles: readonly string[];
  /** How long a token is good for, in seconds. Short, to see what the app does when one runs out. */
  lifetime: number;
  /** The programs that may sign in as themselves (`./clients.ts`). None, unless they are named. */
  clients?: readonly DevClient[];
}>;

export type IdentityProvider = Readonly<{
  /** What its tokens name as `iss`, and where its discovery document is. */
  issuer: string;
  /** Where its keys are: what the service is told as `OIDC_JWKS_URL`. */
  jwks: string;
  close: () => Promise<void>;
}>;

type Claims = Readonly<Record<string, unknown>>;

type Answer = Readonly<{
  status: number;
  headers?: Readonly<Record<string, string>>;
  body?: string;
}>;

/** The names it may listen at: this machine's own, and no address anybody else can reach. */
const HOSTS: readonly string[] = ["localhost", "127.0.0.1"];

/** How long a code is good for, in seconds: the time it takes a browser to come back with it. */
const CODE_LIFETIME = 60;

/**
 * What the `sub` of a program's token begins with. Nobody can sign in at the
 * page under a name that does, so whoever reads one in a record of what was
 * changed knows it was a program and which.
 */
export const CLIENT = "client:";

/** The cookie that remembers who signed in, so that coming back does not ask again. */
const REMEMBERED = "dev_identity";

const base64url = (value: string | Buffer): string => Buffer.from(value).toString("base64url");

/** A signed statement: a JWT, signed with this provider's own key. */
const stated = (claims: Claims, key: KeyObject, kid: string): string => {
  const signed = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }))}.${base64url(JSON.stringify(claims))}`;

  return `${signed}.${sign("sha256", Buffer.from(signed), key).toString("base64url")}`;
};

/**
 * What a statement says, if this provider signed it and it has not run out.
 * `undefined` for anything else: a code somebody made up, a cookie from the
 * last time this was started.
 */
const believed = (statement: string, key: KeyObject, now: number): Claims | undefined => {
  const [header = "", payload = "", signature = ""] = statement.split(".");

  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Claims;

    return verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      key,
      Buffer.from(signature, "base64url"),
    ) &&
      typeof claims["exp"] === "number" &&
      claims["exp"] > now
      ? claims
      : undefined;
  } catch {
    return undefined;
  }
};

const escaped = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ??
      character,
  );

/**
 * Whether an address is on this machine. A browser is sent back to no other:
 * a code is as good as a sign-in, and this provider hands one to whoever asks.
 */
const onThisMachine = (address: string): boolean => {
  const url = URL.parse(address);

  return (
    url !== null &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const list = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

const page = (title: string, body: string): Answer => ({
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  body: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<style>
body { font: 16px/1.5 system-ui, sans-serif; max-width: 28rem; margin: 3rem auto; padding: 0 1rem; }
.warning { border: 2px solid #b45309; background: #fffbeb; padding: 0.75rem 1rem; }
label { display: block; margin: 0.5rem 0; }
input[type="text"] { font: inherit; width: 100%; box-sizing: border-box; padding: 0.4rem; }
button { font: inherit; padding: 0.5rem 1.25rem; margin-top: 1rem; }
</style>
</head>
<body>
<p class="warning"><strong>Development sign-in.</strong> This asks for no password and believes
whatever is entered. It is not an identity provider and must never be reachable by anyone else.</p>
${body}
</body>
</html>`,
});

const refusedPage = (said: string): Answer => ({
  ...page("Development sign-in", `<h1>That cannot be done</h1><p>${escaped(said)}</p>`),
  status: 400,
});

const json = (status: number, value: unknown): Answer => ({
  status,
  headers: {
    "content-type": "application/json",
    "cache-control": "no-store",
    // The app is on another origin (another port), and asks from a browser.
    "access-control-allow-origin": "*",
  },
  body: JSON.stringify(value),
});

const sentTo = (location: string, headers: Readonly<Record<string, string>> = {}): Answer => ({
  status: 303,
  headers: { location, "cache-control": "no-store", ...headers },
});

/** What a sign-in was asked for with: the query of `/authorize`, kept through the page as it is. */
const REQUEST = [
  "client_id",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
] as const;

type Provider = Readonly<{
  settings: IdentitySettings;
  issuer: string;
  key: KeyObject;
  published: KeyObject;
  kid: string;
}>;

/** Why a sign-in cannot be started as it was asked for, or `undefined` when it can. */
const unanswerable = (asked: URLSearchParams): string | undefined =>
  !onThisMachine(asked.get("redirect_uri") ?? "")
    ? "redirect_uri is not an address on this machine. This provider sends a browser nowhere else."
    : (asked.get("client_id") ?? "") === ""
      ? "The request names no client_id."
      : asked.get("response_type") !== "code"
        ? 'response_type has to be "code".'
        : asked.get("code_challenge_method") !== "S256" ||
            (asked.get("code_challenge") ?? "") === ""
          ? "The request has no PKCE challenge (code_challenge, with code_challenge_method=S256)."
          : undefined;

/** Back to the app with a code that says who signed in and what the sign-in was asked with. */
const granted = (
  provider: Provider,
  asked: URLSearchParams,
  who: Readonly<{ sub: string; roles: readonly string[] }>,
  now: number,
): Answer => {
  const back = URL.parse(asked.get("redirect_uri") ?? "");

  if (back === null) return refusedPage("redirect_uri is not an address.");

  const code = stated(
    {
      use: "code",
      sub: who.sub,
      roles: who.roles,
      client_id: asked.get("client_id"),
      redirect_uri: asked.get("redirect_uri"),
      scope: asked.get("scope") ?? "",
      nonce: asked.get("nonce") ?? undefined,
      challenge: asked.get("code_challenge"),
      exp: now + CODE_LIFETIME,
    },
    provider.key,
    provider.kid,
  );
  const remembered = stated(
    {
      use: "remembered",
      sub: who.sub,
      roles: who.roles,
      exp: now + provider.settings.lifetime * 24,
    },
    provider.key,
    provider.kid,
  );
  const query = [
    ["code", code],
    ...(asked.get("state") === null ? [] : [["state", asked.get("state") ?? ""]]),
    // Which provider is answering, for a client that checks (RFC 9207).
    ["iss", provider.issuer],
  ]
    .map(([name, value]) => `${name}=${encodeURIComponent(value ?? "")}`)
    .join("&");

  return sentTo(
    `${back.origin}${back.pathname}${back.search === "" ? "?" : `${back.search}&`}${query}`,
    {
      "set-cookie": `${REMEMBERED}=${remembered}; Path=/; HttpOnly; SameSite=Lax`,
    },
  );
};

const cookieOf = (request: IncomingMessage, name: string): string | undefined =>
  (request.headers.cookie ?? "")
    .split(";")
    .map((pair) => pair.trim().split("="))
    .find(([key]) => key === name)?.[1];

const askWho = (provider: Provider, asked: URLSearchParams): Answer =>
  page(
    "Development sign-in",
    `<h1>Who are you?</h1>
<form method="post" action="/authorize">
${REQUEST.flatMap((name) => {
  const value = asked.get(name);

  return value === null ? [] : [`<input type="hidden" name="${name}" value="${escaped(value)}">`];
}).join("\n")}
<label>Name <input type="text" name="sub" value="developer" required autofocus></label>
<fieldset>
<legend>Roles</legend>
${
  provider.settings.roles.length === 0
    ? "<p>No rule of this project names a role.</p>"
    : provider.settings.roles
        .map(
          (role) =>
            `<label><input type="checkbox" name="role" value="${escaped(role)}"> ${escaped(role)}</label>`,
        )
        .join("\n")
}
<label>Others, with spaces between <input type="text" name="roles"></label>
</fieldset>
<button type="submit">Sign in</button>
</form>`,
  );

const authorize = (provider: Provider, request: IncomingMessage, url: URL, now: number): Answer => {
  const problem = unanswerable(url.searchParams);

  if (problem !== undefined) return refusedPage(problem);

  const remembered = believed(cookieOf(request, REMEMBERED) ?? "", provider.published, now);

  // Somebody who signed in already is not asked again, as at a real provider,
  // unless the app asks for exactly that.
  return remembered?.["use"] === "remembered" && url.searchParams.get("prompt") !== "login"
    ? granted(
        provider,
        url.searchParams,
        { sub: text(remembered["sub"]), roles: list(remembered["roles"]) },
        now,
      )
    : askWho(provider, url.searchParams);
};

const signedIn = (provider: Provider, form: URLSearchParams, now: number): Answer => {
  const problem = unanswerable(form);
  const sub = (form.get("sub") ?? "").trim();

  return problem !== undefined
    ? refusedPage(problem)
    : sub === "" || sub.toLowerCase().startsWith(CLIENT)
      ? refusedPage(
          sub === ""
            ? "A name is needed: it is who the service will take you to be."
            : `A name that begins with "${CLIENT}" is a program's, and a program does not sign in here.`,
        )
      : granted(
          provider,
          form,
          {
            sub,
            roles: [
              ...form.getAll("role"),
              ...(form.get("roles") ?? "").split(" ").filter((role) => role !== ""),
            ].filter((role, at, all) => all.indexOf(role) === at),
          },
          now,
        );
};

const refusedGrant = (error: string, description: string): Answer =>
  json(400, { error, error_description: description });

/**
 * An access token, for calling the service with. One shape, whoever it is for,
 * so that the service checks a program's exactly as it checks a person's.
 */
const accessToken = (
  provider: Provider,
  who: Readonly<{ sub: unknown; roles: unknown; client: unknown }>,
  now: number,
  others: Claims = {},
): string => {
  const { lifetime, audience } = provider.settings;

  return stated(
    {
      iss: provider.issuer,
      sub: who.sub,
      iat: now,
      exp: now + lifetime,
      aud: audience,
      name: who.sub,
      // What Keycloak says of a token for calling a service with, and
      // which client it was issued to: the service reads both.
      typ: "Bearer",
      azp: who.client,
      // Where Keycloak puts the roles somebody holds at one client, under
      // that client's name, which is where the service looks unless it is
      // told otherwise: the roles held at the service itself, and not the
      // realm's, which are every service's at once.
      resource_access: { [audience]: { roles: who.roles } },
      ...others,
    },
    provider.key,
    provider.kid,
  );
};

/** Whether two texts are one, in a time that does not say how much of them is. */
const same = (one: string, other: string): boolean => {
  const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

  return timingSafeEqual(digest(one), digest(other));
};

/**
 * A token for a program, which signs in as itself: the client-credentials
 * grant. What it is given is what `dev.env` says it holds, and nothing in the
 * request adds to that.
 *
 * Never to a page in a browser. A browser says which page a request comes from
 * (`Origin`), and this provider is where any page the developer has open could
 * reach it, with a secret that is written in a repository. So a request that
 * says so is refused, and no answer here is one another origin may read.
 */
const clientToken = (
  provider: Provider,
  request: IncomingMessage,
  form: URLSearchParams,
  now: number,
): Answer => {
  const unread = (answered: Answer): Answer => ({
    ...answered,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

  if (request.headers.origin !== undefined) {
    return unread(
      refusedGrant("unauthorized_client", "A program signs in like this, and not a page."),
    );
  }

  const named = (provider.settings.clients ?? []).find(({ id }) => id === form.get("client_id"));

  // One answer for a name that is not there and for a secret that is wrong.
  if (named === undefined || !same(form.get("client_secret") ?? "", named.secret)) {
    return unread(
      json(401, {
        error: "invalid_client",
        error_description: "dev.env names no client with this client_id and client_secret.",
      }),
    );
  }

  return unread(
    json(200, {
      token_type: "Bearer",
      expires_in: provider.settings.lifetime,
      access_token: accessToken(
        provider,
        { sub: `${CLIENT}${named.id}`, roles: named.roles, client: named.id },
        now,
        // Auth0's word for a token nobody is behind. The service does not
        // read it: it is there for whoever does.
        { gty: "client-credentials" },
      ),
    }),
  );
};

const token = (
  provider: Provider,
  request: IncomingMessage,
  form: URLSearchParams,
  now: number,
): Answer => {
  const grant = form.get("grant_type");

  if (grant === "client_credentials" && (provider.settings.clients ?? []).length > 0) {
    return clientToken(provider, request, form, now);
  }
  if (grant !== "authorization_code") {
    return refusedGrant(
      "unsupported_grant_type",
      grant === "client_credentials"
        ? "Only authorization_code is given here: dev.env names no client."
        : "Only authorization_code is given here.",
    );
  }

  const code = believed(form.get("code") ?? "", provider.published, now);

  if (code === undefined || code["use"] !== "code") {
    return refusedGrant("invalid_grant", "The code is not one this provider gave, or has run out.");
  }
  if (
    code["client_id"] !== form.get("client_id") ||
    code["redirect_uri"] !== form.get("redirect_uri")
  ) {
    return refusedGrant("invalid_grant", "The code was given to another client or address.");
  }
  // PKCE: whoever redeems the code has to be whoever asked for it.
  if (
    createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url") !== code["challenge"]
  ) {
    return refusedGrant("invalid_grant", "The code_verifier does not match the challenge.");
  }

  const { lifetime } = provider.settings;
  const who = { iss: provider.issuer, sub: code["sub"], iat: now, exp: now + lifetime };
  const scope = text(code["scope"]);

  return json(200, {
    token_type: "Bearer",
    expires_in: lifetime,
    scope,
    access_token: accessToken(
      provider,
      { sub: code["sub"], roles: code["roles"], client: code["client_id"] },
      now,
    ),
    ...(scope.split(" ").includes("openid")
      ? {
          id_token: stated(
            {
              ...who,
              aud: code["client_id"],
              name: code["sub"],
              // What Keycloak says of this one. The service refuses a token
              // that says it, so the token meant for the app cannot be what
              // the service is called with, even by a mistake in its settings.
              typ: "ID",
              azp: code["client_id"],
              ...(code["nonce"] === undefined ? {} : { nonce: code["nonce"] }),
            },
            provider.key,
            provider.kid,
          ),
        }
      : {}),
  });
};

const discovery = (provider: Provider): Answer => {
  // Said where it is so, and only there.
  const programs = (provider.settings.clients ?? []).length > 0;

  return json(200, {
    issuer: provider.issuer,
    authorization_endpoint: `${provider.issuer}/authorize`,
    token_endpoint: `${provider.issuer}/token`,
    jwks_uri: `${provider.issuer}/jwks`,
    end_session_endpoint: `${provider.issuer}/logout`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", ...(programs ? ["client_credentials"] : [])],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", ...(programs ? ["client_secret_post"] : [])],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    scopes_supported: ["openid"],
    authorization_response_iss_parameter_supported: true,
  });
};

const logout = (url: URL): Answer => {
  const back = url.searchParams.get("post_logout_redirect_uri") ?? "";
  const forgotten = { "set-cookie": `${REMEMBERED}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` };

  return onThisMachine(back)
    ? sentTo(back, forgotten)
    : { ...page("Development sign-in", "<h1>Signed out</h1>"), headers: { ...forgotten } };
};

/** Everything a request's body holds, as a form. */
const formOf = async (request: IncomingMessage): Promise<URLSearchParams> => {
  const body = await wholeOf(request);

  return (
    URL.parse(`http://form/?${body}`)?.searchParams ??
    (URL.parse("http://form/") as URL).searchParams
  );
};

const answer = async (provider: Provider, request: IncomingMessage): Promise<Answer> => {
  const url = URL.parse(request.url ?? "/", provider.issuer);
  const now = Math.floor(Date.now() / 1000);
  const route = `${request.method ?? "GET"} ${url?.pathname ?? ""}`;

  if (url === null) return json(404, { error: "not_found" });

  switch (route) {
    case "GET /.well-known/openid-configuration":
      return discovery(provider);
    case "GET /jwks":
      return json(200, {
        keys: [
          {
            ...provider.published.export({ format: "jwk" }),
            kid: provider.kid,
            use: "sig",
            alg: "RS256",
          },
        ],
      });
    case "GET /authorize":
      return authorize(provider, request, url, now);
    case "POST /authorize":
      return signedIn(provider, await formOf(request), now);
    case "POST /token":
      return token(provider, request, await formOf(request), now);
    case "OPTIONS /token":
      return {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "POST",
        },
      };
    case "GET /logout":
      return logout(url);
    // A subset on purpose: every other path and method is not this provider's.
    default:
      return json(404, { error: "not_found" });
  }
};

const send = (response: ServerResponse, answered: Answer): void => {
  response.writeHead(answered.status, answered.headers);
  response.end(answered.body);
};

/**
 * Starts the provider. On this machine only: it listens at `localhost`, which
 * is this machine's name for itself, so nothing off this machine can reach it
 * whatever a firewall says. By that name and not by number, like the web app's
 * own development server: the browser, the service and this then all mean the
 * same address by it, whichever of the two numbers the name stands for here.
 * `settings.host` has it be the number 127.0.0.1 and no other instead.
 */
export const identityProvider = (settings: IdentitySettings): Promise<IdentityProvider> => {
  const { host = "localhost" } = settings;

  if (!HOSTS.includes(host)) {
    return Promise.reject(
      new Error(
        `The development provider believes whoever is at its page, so it listens at ${HOSTS.join(" or ")} and nowhere else. It was told ${JSON.stringify(host)}.`,
      ),
    );
  }

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = randomBytes(8).toString("hex");

  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : settings.port;

      answer(
        {
          settings,
          issuer: `http://${host}:${port}`,
          key: privateKey,
          published: publicKey,
          kid,
        },
        request,
      ).then(
        (answered) => send(response, answered),
        () => send(response, json(500, { error: "server_error" })),
      );
    });

    server.once("error", reject);
    server.listen(settings.port, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : settings.port;
      const issuer = `http://${host}:${port}`;

      resolve({
        issuer,
        jwks: `${issuer}/jwks`,
        close: () =>
          new Promise((closed) => {
            server.close(() => closed());
            server.closeAllConnections();
          }),
      });
    });
  });
};
