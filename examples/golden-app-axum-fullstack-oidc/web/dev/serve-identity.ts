import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { identityProvider } from "./identity";

// `npm run dev:identity`: the identity provider to develop against, started
// by itself. `npm run dev` starts it with the rest. See `./identity.ts` for
// what it is and, above all, what it is not.

type Config = Readonly<{
  resources?: readonly Readonly<{ access?: Readonly<Record<string, unknown>> }>[];
}>;

/** Every role a rule in formation.config.json names, each once: what the page offers to sign in with. */
const rolesNamed = (config: Config): readonly string[] =>
  (config.resources ?? [])
    .flatMap((resource) => Object.values(resource.access ?? {}))
    .flatMap((rule) =>
      Array.isArray(rule) ? rule.filter((role): role is string => typeof role === "string") : [],
    )
    .filter((role, at, all) => all.indexOf(role) === at);

/** A setting that has to be a whole number, or what it is when nobody says. */
const whole = (value: string | undefined, otherwise: number): number =>
  /^\d+$/.test(value ?? "") ? Number(value) : otherwise;

// formation.config.json is in the folder this is run from, which `npm run`
// makes the package's own, or one folder up where the web app is a folder of
// a larger project and the config is that project's. The package's own
// first, so that one further up is never read over it, and where neither is
// there, so that what fails names the usual place.
const HERE = "formation.config.json";
const CONFIG = existsSync(HERE) || !existsSync(`../${HERE}`) ? HERE : `../${HERE}`;

const provider = await identityProvider({
  port: whole(process.env["IDENTITY_PORT"], 9090),
  audience: process.env["OIDC_AUDIENCE"] || "api",
  roles: rolesNamed(JSON.parse(await readFile(CONFIG, "utf8")) as Config),
  // An hour, unless told: set it to a few seconds to see what the app does
  // when a sign-in runs out.
  lifetime: whole(process.env["IDENTITY_LIFETIME"], 3600),
});

console.log(
  `Development sign-in at ${provider.issuer} (no password: for this machine only, never for anything real)`,
);
