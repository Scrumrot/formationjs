import { APP, at } from "./addresses";

// Who calls the project in this run, as far as the processes it starts have
// to be told. Here somebody signs in, so the provider this project is
// developed against is started too (`identity.ts`), and the service and the
// app are told of it under the names `npm run dev` tells them
// (`scripts/dev.mjs`).
//
// None of this is a secret. The app is a public client and has none, and the
// key the provider signs with is made when it starts and never leaves it.

/** Something the run starts beside the service and the app, and the line it prints once it can be asked. */
export type Started = Readonly<{
  name: string;
  command: string;
  wait: Readonly<{ stdout: RegExp }>;
}>;

/** What `"auth"` in formation.config.json has to say for this run to be the one for it. */
export const WRITTEN_FOR: string | undefined = "oidc";

/** Where somebody signs in while the run is on. Not the port `npm run dev` has it on, which may be up. */
export const IDENTITY = at(9110);

/** The name this run's service goes by at the provider: who a token has to be meant for. */
export const AUDIENCE = "browser-run";

/** The name the app goes by there. */
const CLIENT = "web";

export const STARTED: readonly Started[] = [
  {
    name: "identity",
    command: "node --import tsx test/browser/identity.ts",
    wait: { stdout: /Development sign-in at/ },
  },
];

/** What the service is told, by the name of the setting. */
export const TOLD_SERVICE: Readonly<Record<string, string>> = {
  OIDC_ISSUER: IDENTITY.url,
  OIDC_AUDIENCE: AUDIENCE,
  OIDC_JWKS_URL: `${IDENTITY.url}/jwks`,
};

/**
 * What builds the app and serves it is told. What serves it writes the first
 * three into the page, and the page goes by those. The build is told the same
 * so that it has no other provider in it, whatever an env file here names.
 */
export const TOLD_APP: Readonly<Record<string, string>> = {
  OIDC_ISSUER: IDENTITY.url,
  OIDC_CLIENT_ID: CLIENT,
  OIDC_SCOPE: "openid",
  VITE_OIDC_ISSUER: IDENTITY.url,
  VITE_OIDC_CLIENT_ID: CLIENT,
  VITE_OIDC_SCOPE: "openid",
};

export { APP as PAGES };
