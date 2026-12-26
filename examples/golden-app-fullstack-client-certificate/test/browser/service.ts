import { HOST, SERVICE } from "./addresses";
import { TOLD_SERVICE } from "./callers";
import { authentication } from "./published";
import { tell } from "./settings";
import { heldTo } from "./written-for";

// The project's own service, for a browser's run: `src/server.ts` as it is,
// told where to listen and to keep its records in memory. A database set up by
// the project's own migrations, that is gone when the process is.

heldTo(authentication);

// Whatever this terminal has set, the run makes and removes records, and no
// real database is to be where it does that.
tell({ ...TOLD_SERVICE, PORT: String(SERVICE.port), HOST, DATA_DIR: "memory://" }, [
  "DATABASE_URL",
  "DATABASE_PASSWORD_FILE",
]);

await import("../../src/server");
