#!/usr/bin/env node
import { reportCrash, runProgram } from "./program.js";
import { outputFlushed } from "./stdout.js";

// Nothing a run can expect to go wrong reaches this `catch`: a wrong flag, an
// unreadable schema, an edited file, a file system that refuses are all values
// a run ends with. What does reach it is a bug, and it is still answered in
// the form that was asked for.
await runProgram(process.argv).catch((cause: unknown) => {
  process.exitCode = reportCrash(cause, process.argv);
});

// The run is over, so the process ends here and not when the event loop
// happens to empty. Reading a Zod schema runs the user's module, and one that
// opens a connection or starts a timer on import would otherwise keep a
// finished command alive for good. The output is flushed first: exiting with
// a write still queued would cut short the very document a caller is parsing.
await outputFlushed();
process.exit();
