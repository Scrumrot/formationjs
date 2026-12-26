import { createServer, request } from "node:http";
import { pipeline } from "node:stream";

import { APP, HOST } from "./addresses";
import { PAGES, UNCERTIFIED, WRITTEN } from "./callers";
import { tell } from "./settings";

// Stands where the proxy in front of a deployed app is, for as long as this
// run lasts. It passes each request on to what serves the app, line for line,
// but for the headers that say whose certificate it came with: those it
// takes out, whoever sent them, and writes itself. At one port it writes the
// one certificate this run has, and at the other none, which is what a proxy
// passes on of a browser that showed none.
//
// Which of the two a browser is, it says by where it goes, and not by
// anything it sends. Nothing a page or a test sends can make it somebody.

/** A request's header lines, in pairs as they came, without the ones that are this proxy's to write. */
const kept = (lines: readonly string[]): readonly string[] =>
  lines.filter((_, place) => !((lines[place - (place % 2)] ?? "").toLowerCase() in WRITTEN));

const standing = (port: number, written: readonly string[]): Promise<void> =>
  new Promise((up, failed) => {
    createServer((incoming, answer) => {
      const passed = request(
        {
          host: HOST,
          port: APP.port,
          method: incoming.method,
          path: incoming.url,
          headers: [...kept(incoming.rawHeaders), ...written],
        },
        (response) => {
          answer.writeHead(response.statusCode ?? 502, response.rawHeaders);
          // Ended with it: an answer that stops half way is one the browser
          // is told has stopped, and is not left waiting for the rest of.
          pipeline(response, answer, () => {});
        },
      );

      // What is behind it is down, or stopped in the middle: the browser is
      // told that much, and is not left waiting.
      passed.on("error", () => answer.destroy());
      incoming.pipe(passed);
    })
      .once("error", failed)
      .listen(port, HOST, up);
  });

// Nothing here reads a setting, and nothing it loads should find one.
tell({});

await standing(PAGES.port, Object.entries(WRITTEN).flat());
await standing(UNCERTIFIED.port, []);

console.log(
  `Standing in for the proxy at ${PAGES.url}, and with no certificate at ${UNCERTIFIED.url}`,
);
