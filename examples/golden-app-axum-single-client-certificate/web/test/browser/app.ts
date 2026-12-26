import { join } from "node:path";

import { APP } from "./addresses";
import { BUILT, built } from "./built";
import { TOLD_APP, TOLD_SERVICE } from "./callers";
import { hasToBeBuilt, started } from "./program";
import { authentication } from "./published";
import { heldTo } from "./written-for";

// The whole site as it is deployed, for a browser's run: the app, built, and
// the project's own program told where that is (`WEB_ROOT`), which serves it
// with the policy it sends (`src/web.rs`). A style the policy keeps out of the
// page is then missing here too, which no development server would show.
//
// The compressed copies `npm run build` leaves beside the files are not made,
// so each is sent as it is.

heldTo(authentication);
hasToBeBuilt();

await built();

started(APP.port, { ...TOLD_SERVICE, ...TOLD_APP, WEB_ROOT: join(BUILT, "dist", "web") });
