import { authentication } from "../../src/app";
import { HOST, SERVICE } from "./addresses";

// The project's own service, for a browser's run: `src/server.ts` as it is,
// told where to listen and to keep its records in memory. A database set up by
// the project's own migrations, that is gone when the process is.

if (authentication !== undefined) {
  console.error(
    `formation.config.json says callers are identified ("auth": "${authentication}"), and this run signs nobody in: every page would be a refusal. It is for a project whose routes are open.`,
  );
  process.exit(1);
}

// Whatever this terminal has set, the run makes and removes records, and no
// real database is to be where it does that.
["DATABASE_URL", "DATABASE_PASSWORD_FILE"].forEach((name) =>
  Reflect.deleteProperty(process.env, name),
);
Object.assign(process.env, {
  PORT: String(SERVICE.port),
  HOST,
  DATA_DIR: "memory://",
});

await import("../../src/server");
