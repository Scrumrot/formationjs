import { createServer } from "node:http";

import type { Express } from "express";

import { refusingElsewhere } from "./cross-site";
import type { Serving } from "./settings";
import { answeredWithin, closing, limitsOf, stoppedWithin } from "./timeout";

// How this project's app is put on a port. This is the one file that knows the
// app is an Express app: `src/server.ts` and the tests only ask for something
// that is listening.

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
export const listen = (app: Express, serving: Serving): Promise<Listening> =>
  new Promise((resolve, reject) => {
    const leaving = new AbortController();
    // Node's server, made here and handed the app, which is all `app.listen`
    // does. Made here because one thing has to be said as it is made: how
    // long a request may take to arrive, which is Node's to keep. See
    // `limitsOf`, in `src/timeout.ts`.
    const server = createServer(limitsOf(serving.requestTimeout), app);

    // A write that a browser says a page of another site had it send is
    // answered here, and the app never hears of it: see `src/cross-site.ts`.
    // First, while the only thing listening is the app: what is listed below
    // is listed ahead of this, and is asked of every request, refused or not.
    refusingElsewhere(server);

    // How it stops, which is not left to Node's own `close`: that waits for
    // ever on a client that has not finished asking. See `stoppedWithin`, in
    // `src/timeout.ts`.
    const stop = stoppedWithin(server, serving.requestTimeout);

    // Most often a port that is already taken, or an address that is not this
    // machine's.
    server.once("error", reject);
    server.listen({ port: serving.port, host: serving.host }, () => {
      const address = server.address();

      resolve({
        port: typeof address === "object" && address !== null ? address.port : serving.port,
        leave: () => leaving.abort(),
        close: () => {
          leaving.abort();
          return stop();
        },
      });
    });

    // And how long one that has arrived waits for its answer to begin,
    // counted from here: see `src/timeout.ts`.
    server.prependListener("request", answeredWithin(serving.requestTimeout));

    // Which answers close the connection they came on: one that begins
    // before its request's body has been read, and every one once this server
    // has been told to leave. See `closing`, in `src/timeout.ts`.
    server.prependListener("request", closing(leaving.signal));
  });
