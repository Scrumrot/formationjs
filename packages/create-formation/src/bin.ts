#!/usr/bin/env node
import { buildProgram } from "@formationjs/cli";

import { createArguments, keptByNpm, keptMessage } from "./arguments.js";

const program = buildProgram();
const given = createArguments(process.argv);

// Read from the command itself, so a flag `formation create` gains is looked
// for here with nothing to keep in step.
const flags =
  program.commands
    .find((command) => command.name() === given[2])
    ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

const kept = keptByNpm(flags, process.argv, process.env);

// Refused before anything is read or written: what npm kept may have been
// `--dry-run`.
if (kept.length === 0) {
  await program.parseAsync([...given]);
} else {
  console.error(keptMessage(kept));
  process.exitCode = 1;
}
