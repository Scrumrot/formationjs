import { APP, HOST, SERVICE } from "./addresses";
import { BUILT, built } from "./built";

// The app as it is deployed, for a browser's run: built, and served by the
// project's own `src/web-server.ts` with the policy that server sends. A style
// the policy keeps out of the page is then missing here too, which no
// development server would show.

await built();

Object.assign(process.env, { PORT: String(APP.port), HOST, API_URL: SERVICE.url });
// It serves `dist/web` of wherever it is started.
process.chdir(BUILT);

await import("../../src/web-server");
