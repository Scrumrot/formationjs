import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { clientsIn } from "./clients";
import { identityProvider } from "./identity";

// `npm run dev:identity`: the identity provider to develop against, started
// by itself. `npm run dev` starts it with the rest. See `./identity.ts` for
// what it is and, above all, what it is not.

type Config = Readonly<{
  resources?: readonly Readonly<{
    access?: Readonly<Record<string, unknown>>;
    moves?: Readonly<Record<string, unknown>>;
  }>[];
}>;

/**
 * Every role a rule in formation.config.json names, each once: what the page
 * offers to sign in with. A rule is under "access", or under "moves" where
 * making one takes a role: left out, nobody would be offered the one role
 * that approves something.
 */
const rolesNamed = (config: Config): readonly string[] =>
  (config.resources ?? [])
    .flatMap(({ access, moves }) => [...Object.values(access ?? {}), ...Object.values(moves ?? {})])
    .flatMap((rule) =>
      Array.isArray(rule) ? rule.filter((role): role is string => typeof role === "string") : [],
    )
    .filter((role, at, all) => all.indexOf(role) === at);

/** A setting that has to be a whole number, or what it is when nobody says. */
const whole = (value: string | undefined, otherwise: number): number =>
  /^\d+$/.test(value ?? "") ? Number(value) : otherwise;

const PORT = whole(process.env["IDENTITY_PORT"], 9090);

// `npm run dev` starts this only where the terminal names no provider, and then
// hands it its own address under the same name. So any other is a real one, and
// where there is a real one, one that believes everybody has no business.
const NAMED = process.env["OIDC_ISSUER"] ?? "";

if (NAMED !== "" && NAMED !== `http://localhost:${PORT}`) {
  throw new Error(
    "OIDC_ISSUER names an identity provider, so the one to develop against is not started. Unset it to have this one.",
  );
}

// formation.config.json is in the folder this is run from, which `npm run`
// makes the package's own, or one folder up where the web app is a folder of
// a larger project and the config is that project's. The package's own
// first, so that one further up is never read over it, and where neither is
// there, so that what fails names the usual place.
const HERE = "formation.config.json";
const CONFIG = existsSync(HERE) || !existsSync(`../${HERE}`) ? HERE : `../${HERE}`;

// Which programs may sign in as themselves: said in the project's dev.env,
// beside its config, and nowhere else. No file, or no line in it, is none.
const DEV_ENV = join(dirname(CONFIG), "dev.env");
const clients = existsSync(DEV_ENV) ? clientsIn(await readFile(DEV_ENV, "utf8")) : [];

const provider = await identityProvider({
  port: PORT,
  audience: process.env["OIDC_AUDIENCE"] || "api",
  // Without the mark some editors begin a file with (U+FEFF): formation
  // takes it off the same file, and `JSON.parse` refuses it.
  roles: rolesNamed(JSON.parse((await readFile(CONFIG, "utf8")).replace(/^\uFEFF/, "")) as Config),
  // An hour, unless told: set it to a few seconds to see what the app does
  // when a sign-in runs out.
  lifetime: whole(process.env["IDENTITY_LIFETIME"], 3600),
  clients,
});

console.log(
  `Development sign-in at ${provider.issuer} (no password: for this machine only, never for anything real)`,
);

// By name, and never the secret: a terminal is copied from.
if (clients.length > 0) {
  console.log(
    `Programs that may sign in to it: ${clients.map(({ id }) => id).join(", ")} (dev.env)`,
  );
}
