import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

import { BUILT as PROGRAM, environmentFor } from "../service";
import { HOST } from "./addresses";
import { PROJECT } from "./project";

// The project's own program, for a browser's run: the one `cargo build` left,
// found where the tests beside this folder find it (`../service.ts`). It is
// never built here. A run that finds none says so and does not start.

/** Ends this process, with a sentence, where there is no program to start. */
export const hasToBeBuilt = (): void => {
  if (!existsSync(PROGRAM)) {
    console.error(
      `There is no ${PROGRAM}. A browser's run starts the project's real service, which is the program cargo builds: run "cargo build" in ${PROJECT} first. If cargo builds somewhere else here, run this with CARGO_TARGET_DIR set to the folder that holds debug/.`,
    );
    process.exit(1);
  }
};

/**
 * Starts it on this machine alone, and prints what it prints: its first line
 * says it can be asked, which is what the run waits for.
 *
 * It reads its settings from its environment, and is handed what those tests
 * hand it: nothing this terminal says of a database, of who is calling or of
 * a built app, and then `told`. With no database it keeps its records in
 * memory, and they are gone when it is.
 */
export const started = (port: number, told: Readonly<Record<string, string>>): void => {
  const program = spawn(PROGRAM, [], {
    cwd: PROJECT,
    env: { ...environmentFor(process.env, told), PORT: String(port), HOST },
    stdio: ["ignore", "inherit", "inherit"],
  });

  program.once("error", (cause) => {
    console.error(`${PROGRAM} could not be started: ${String(cause)}`);
    process.exit(1);
  });
  // One that ends takes this with it, so that the run hears of it; and this,
  // ending, takes the program.
  program.once("exit", (code) => process.exit(code ?? 1));
  process.once("exit", () => program.kill("SIGKILL"));
};
