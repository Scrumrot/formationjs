import { authentication } from "../../src/app";
import { HOST, SERVICE } from "./addresses";
import { TOLD_SERVICE, WRITTEN_FOR } from "./callers";
import { tell } from "./settings";

// The project's own service, for a browser's run: `src/server.ts` as it is,
// told where to listen and to keep its records in memory. A database set up by
// the project's own migrations, that is gone when the process is.

/** How formation.config.json says it, for the one there is and for the one there should be. */
const said = (auth: string | undefined): string => `"auth": "${auth ?? "none"}"`;

if (authentication !== WRITTEN_FOR) {
  console.error(
    `formation.config.json says ${said(authentication)}, and this run was written for a project that says ${said(WRITTEN_FOR)}: it would find a page it does not know how to get past. A project created with --auth ${authentication ?? "none"} --tests playwright has the run for this one, in test/browser.`,
  );
  process.exit(1);
}

// Whatever this terminal has set, the run makes and removes records, and no
// real database is to be where it does that.
tell({ ...TOLD_SERVICE, PORT: String(SERVICE.port), HOST, DATA_DIR: "memory://" }, [
  "DATABASE_URL",
  "DATABASE_PASSWORD_FILE",
]);

await import("../../src/server");
