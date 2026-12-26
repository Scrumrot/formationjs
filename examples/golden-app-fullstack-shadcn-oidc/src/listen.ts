import { serve } from "@hono/node-server";
import type { Hono } from "hono";

import { refusingElsewhere } from "./cross-site";
import type { Serving } from "./settings";
import { answeredWithin, closing, limitsOf, stoppedWithin } from "./timeout";

// How this project's app is put on a port. This is the one file that knows the
// app is a Hono app running on Node: `src/server.ts` and the tests only ask
// for something that is listening. To run somewhere else (Bun, Deno, a
// Worker), this is the file to replace.
//
// Two things go with Node's server and do not come along. A project that asks
// who is calling reads the request's header lines as Node took them in
// (`rawHeaders`, in the generated routes): that is how a header sent twice is
// told from one sent once, and how a request of a hundred header lines or
// more is told at all. Any other runtime hands the routes headers already
// joined, where a repeat cannot be seen and the lines cannot be counted. So
// before serving such a project from anything else, see that whatever stands
// in front writes over a caller's own headers and bounds how many it passes
// on: the comment over `headerOf` in the generated routes says what is left
// to it.

export type Listening = Readonly<{
  /** The port it ended up on: the one asked for, or a free one when asked for 0. */
  port: number;
  /**
   * From here on, every answer asks its client to close the connection it
   * came on. For a server that is about to stop: a client that keeps its
   * connections open then makes its next one, to a server that is staying.
   */
  leave: () => void;
  /**
   * Stops taking requests, and resolves once the ones in flight are answered
   * and every connection is closed, which is within the time a request is
   * given and a tenth: see `stoppedWithin`, in `src/timeout.ts`.
   */
  close: () => Promise<void>;
}>;

/**
 * Puts the app where `serving` says: a port, an address and how long a
 * request is given (`src/settings.ts`).
 *
 * With no address, every address this machine has, which is what Node does
 * for a server that is told none: IPv6 and IPv4 both, on a machine that has
 * both.
 */
export const listen = (app: Hono, serving: Serving): Promise<Listening> =>
  new Promise((resolve, reject) => {
    const leaving = new AbortController();
    const server = serve(
      {
        fetch: app.fetch,
        port: serving.port,
        ...(serving.host === undefined ? {} : { hostname: serving.host }),
        // How long a request may take to arrive, which is Node's to keep:
        // see `limitsOf`, in `src/timeout.ts`.
        serverOptions: limitsOf(serving.requestTimeout),
      },
      (info) => {
        resolve({
          port: info.port,
          leave: () => leaving.abort(),
          close: () => {
            leaving.abort();
            return stop();
          },
        });
      },
    );
    // A write that a browser says a page of another site had it send is
    // answered here, and the app never hears of it: see `src/cross-site.ts`.
    // First, while the only thing listening is the app: what is listed below
    // is listed ahead of this, and is asked of every request, refused or not.
    refusingElsewhere(server);

    // How it stops, which is not left to Node's own `close`: that waits for
    // ever on a client that has not finished asking. See `stoppedWithin`, in
    // `src/timeout.ts`.
    //
    // Asked of Node's HTTP server, which is what `serve` makes unless it is
    // handed something else to make one with (`createServer`). The other
    // branch is for the day it is: an HTTP/2 server has no connections of
    // this kind to close, and stops as it always did.
    const stop =
      "closeAllConnections" in server
        ? stoppedWithin(server, serving.requestTimeout)
        : () =>
            new Promise<void>((closed) => {
              server.close(() => closed());
            });

    // Which answers close the connection they came on: one that begins
    // before its request's body has been read, and every one once this server
    // has been told to leave. See `closing`, in `src/timeout.ts`.
    server.prependListener("request", closing(leaving.signal));

    // And how long one that has arrived waits for its answer to begin,
    // counted from here: see `src/timeout.ts`.
    server.prependListener("request", answeredWithin(serving.requestTimeout));

    // Most often a port that is already taken, or an address that is not this
    // machine's.
    server.once("error", reject);
  });
