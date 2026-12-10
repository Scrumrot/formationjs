/**
 * Standard output, for the two callers that promise what is on it.
 *
 * `formation --json` promises one JSON document on stdout and nothing else, and
 * over stdio an MCP server's stdout *is* the protocol. Neither promise is
 * formation's alone to keep: reading a Zod schema means running the user's
 * module, and whatever that module (or anything it imports) prints lands on the
 * same stream. Redirecting `console.log` is not enough, because `console.info`,
 * `console.table` and a library writing directly all end in the same place:
 * `process.stdout.write`.
 *
 * So the real write is kept here, privately, and the public one can be pointed
 * at stderr. What formation itself has to say on stdout goes through
 * `writeStdout`; everything else in the process, without being asked, says it
 * on stderr.
 */

// Bound when this module is first imported, which is before `reserveStdout`
// can have run (it lives here) and before any schema module is loaded.
const direct = process.stdout.write.bind(process.stdout);

/** Writes to the real stdout, wherever `process.stdout.write` points by now. */
export const writeStdout = (
  chunk: string | Uint8Array,
  done?: (error?: Error | null) => void,
): boolean => direct(chunk, done);

/**
 * Points `process.stdout.write`, which every `console` method ends in, at
 * stderr for the rest of the process. It has to happen before a user module is
 * loaded, and it is never undone: a module can keep printing from a timer long
 * after it was imported.
 *
 * An assignment to a global, on purpose. It is the only way to reach output
 * this process does not write itself, and the two binaries are the only
 * callers.
 */
export const reserveStdout = (): void => {
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
};

/**
 * Resolves once everything written so far has left the process, on both
 * streams. A process that is about to call `process.exit` waits for this
 * first: stdout is asynchronous when it is a pipe on Windows, and exiting
 * with a write still queued truncates the document a caller is parsing.
 */
export const outputFlushed = (): Promise<void> => {
  // A reader that has gone away (`formation describe | head -1`) makes the
  // write fail. That is not worth a stack trace on the way out, and an error
  // nobody listens for would be one.
  const flushed = (
    stream: NodeJS.WriteStream,
    write: (chunk: string, done: () => void) => unknown,
  ): Promise<void> =>
    new Promise((resolve) => {
      stream.once("error", () => resolve());
      write("", () => resolve());
    });

  return Promise.all([
    flushed(process.stdout, (chunk, done) => direct(chunk, done)),
    flushed(process.stderr, (chunk, done) => process.stderr.write(chunk, done)),
  ]).then(() => undefined);
};
