#!/usr/bin/env node
import { Writable } from "node:stream";

import { reserveStdout, writeStdout } from "@formationjs/cli";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createServer } from "./server.js";

// Over stdio, stdout *is* the protocol: one stray line on it and the client
// can no longer parse the stream. The tools themselves print nothing, but a
// Zod schema is a module that gets run, and whatever it prints would land
// there. Sending `console.log` to stderr was not enough: `console.info`,
// `console.table` and a module writing to the stream directly all got through.
// So the stream itself is taken out of everybody's reach. `process.stdout.write`
// points at stderr for the life of the process, from before the first tool
// can load a module.
reserveStdout();

// The transport writes to whatever stream it is given, and by default that is
// `process.stdout`, which now leads to stderr. It is given one built on the
// real write instead, kept by the CLI before the redirect. A `Writable`, so
// that the transport's own waiting for `drain` keeps working.
const protocol = new Writable({
  write: (chunk: Uint8Array, _encoding, done) => {
    writeStdout(chunk, done);
  },
});

await createServer().connect(new StdioServerTransport(process.stdin, protocol));
