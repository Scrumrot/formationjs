import type { FastifyInstance } from "fastify";

import { refusingElsewhere } from "./cross-site";
import type { Serving } from "./settings";
import { answeredWithin, closing, limitsOf, stoppedWithin } from "./timeout";

// How this project's app is put on a port. This is the one file that knows the
// app is a Fastify instance: `src/server.ts` and the tests only ask for
// something that is listening.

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
 */
export const listen = async (app: FastifyInstance, serving: Serving): Promise<Listening> => {
  // How long a request may take to arrive, which is Node's to keep: see
  // `limitsOf`, in `src/timeout.ts`. Fastify makes Node's server itself,
  // before this file is handed the app, and then writes its own choices on
  // it (no limit on a whole request arriving). These are written the same
  // way, over those, before the server listens, which is when Node reads
  // them.
  Object.assign(app.server, limitsOf(serving.requestTimeout));

  // A write that a browser says a page of another site had it send is
  // answered here, and the app never hears of it: see `src/cross-site.ts`.
  // First, while the only thing listening is Fastify: what is listed below
  // is listed ahead of this, and is asked of every request, refused or not.
  refusingElsewhere(app.server);

  // How it stops, which is not left to Fastify's `close` nor to Node's under
  // it: both wait for ever on a client that has not finished asking. See
  // `stoppedWithin`, in `src/timeout.ts`. Node's server is stopped first, and
  // Fastify is told once every connection has closed, when all that is left
  // for it to do is run whatever the app asked to have run as it closes.
  const stop = stoppedWithin(app.server, serving.requestTimeout);

  // And how long one that has arrived waits for its answer to begin, counted
  // from when Node hands it over: see `src/timeout.ts`.
  app.server.prependListener("request", answeredWithin(serving.requestTimeout));

  // With no address, every address this machine has, said out loud: 0.0.0.0.
  // Told only a port, Fastify listens on `localhost` and nothing else, and a
  // server in a container is then one nobody outside the container can reach.
  //
  // It rejects when it cannot listen, most often for a port already taken, or
  // an address that is not this machine's.
  await app.listen({ port: serving.port, host: serving.host ?? "0.0.0.0" });

  const address = app.server.address();
  const leaving = new AbortController();

  // Which answers close the connection they came on: one that begins before
  // its request's body has been read, and every one once this server has
  // been told to leave. See `closing`, in `src/timeout.ts`.
  app.server.prependListener("request", closing(leaving.signal));

  return {
    port: typeof address === "object" && address !== null ? address.port : serving.port,
    leave: () => leaving.abort(),
    close: () => {
      leaving.abort();
      return stop().then(() => app.close());
    },
  };
};
