// One supergraph over a generated subgraph in each language: builds the one in Rust
// and the one in Java, and runs the spec that puts them behind a gateway with the one
// in TypeScript (`examples/golden-api/src/supergraph.test.ts`).
//
//   pnpm golden:supergraph
//
// It builds what is committed and regenerates nothing: that the examples are what the
// generator writes is held by the run of each language (`golden:rust`, `golden:java`),
// and so is what each service answers by itself. It needs cargo and a JDK, 17 or newer.
//
// A script, because the spec has to be told that it was asked for
// (GOLDEN_SUPERGRAPH), and a line of `package.json` cannot set a variable on Windows
// and elsewhere in the same words. Told that, the spec fails where a program is not
// built. Untold, it is skipped.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const examples = fileURLToPath(new URL("../examples/", import.meta.url));

const STEPS = [
  { folder: "golden-rust", command: "cargo", args: ["build", "--locked"] },
  {
    folder: "golden-java",
    command: process.execPath,
    args: ["gradle.mjs", "-p", "notes", "bootJar"],
  },
  {
    folder: "golden-api",
    command: process.execPath,
    args: [
      // By its path and not through pnpm, which Windows starts only through a shell.
      join("node_modules", "vitest", "vitest.mjs"),
      "run",
      "src/supergraph.test.ts",
    ],
  },
];

/** The status of the first step that fails, or 0. One after another: each needs the one before. */
const run = ([step, ...rest]) => {
  if (step === undefined) return 0;

  const { status, error } = spawnSync(step.command, step.args, {
    cwd: join(examples, step.folder),
    stdio: "inherit",
    env: { ...process.env, GOLDEN_SUPERGRAPH: "1" },
  });

  if (error !== undefined) console.error(`${step.command} did not start: ${error.message}`);

  return status === 0 ? run(rest) : (status ?? 1);
};

process.exitCode = run(STEPS);
