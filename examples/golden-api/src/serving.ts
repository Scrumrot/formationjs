import { once } from "node:events";
import type { AddressInfo } from "node:net";

import type { Express } from "express";
import Fastify from "fastify";
import type { FastifyPluginAsync } from "fastify";
import { onTestFinished } from "vitest";

/** A running app, as the one thing a case needs of it: a way to ask it something. */
export type Ask = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * Express has no way to be asked in process, so it is asked the way a client
 * would ask it: over HTTP, on a port of its own on this machine. The server
 * closes when the case that opened it finishes.
 */
export const listening = async (app: Express): Promise<Ask> => {
  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const { port } = server.address() as AddressInfo;

  return (url, init) => fetch(`http://127.0.0.1:${port}${url}`, init);
};

/**
 * Fastify, asked the same way and for the same reason: over HTTP, so that a
 * case is answered with the response a client would get, headers and all. The
 * routes are registered the way their own doc comment says to, on an instance
 * made with no options, and the instance closes when the case finishes.
 */
export const registered = async (prefix: string, routes: FastifyPluginAsync): Promise<Ask> => {
  const app = Fastify();

  void app.register(routes, { prefix });
  await app.listen({ port: 0, host: "127.0.0.1" });
  onTestFinished(() => {
    // A client can hold a connection open that it has asked nothing on yet, and
    // closing in order would wait for that one until it timed out.
    app.server.closeAllConnections();

    return app.close();
  });

  const { port } = app.server.address() as AddressInfo;

  return (url, init) => fetch(`http://127.0.0.1:${port}${url}`, init);
};
