import { HOST } from "./addresses";
import { AUDIENCE, IDENTITY } from "./callers";
import { tell } from "./settings";

// Where somebody signs in while a browser goes through the app: the provider
// this project is developed against (`dev/identity.ts`), as it is, on a port
// of its own on this machine alone. It asks for no password and believes
// whoever is at its page, which is all right for as long as this run lasts
// and for nobody but this run.
//
// Started from here and not with `npm run dev:identity`, which goes by the
// terminal's settings and by `dev.env`. This one goes by what is written
// below: no program may sign in to it, whatever `dev.env` names.

// Before anything of the project's is loaded, which may read a setting as it is.
tell({});

const { identityProvider } = await import("../../dev/identity");
const { roles } = await import("../../src/app");
const { issuer } = await identityProvider({
  host: HOST,
  port: IDENTITY.port,
  audience: AUDIENCE,
  roles,
  // Longer than a run, so that nothing in one ends because it was slow.
  lifetime: 3600,
});

console.log(`Development sign-in at ${issuer}, for this run`);
