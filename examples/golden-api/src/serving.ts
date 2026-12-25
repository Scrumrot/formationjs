import { once } from "node:events";
import { createServer, request } from "node:http";
import type { RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";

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

/** What a Hono app is to whatever serves it: something that answers a request, handed what the server knows besides. */
type Fetching = Readonly<{
  fetch: (request: Request, env?: unknown) => Response | Promise<Response>;
}>;

/** What came back from a request made line by line: see `hosted`. */
export type Raw = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  text: string;
}>;

/**
 * What Node's server is given to have a Hono app answer its requests: each
 * handed to the app as a `Request`, with Node's own beside it as
 * `env.incoming`. See `hosted`, which serves an app with it. It is apart for
 * a case that has to reach the server itself, to give its requests a time
 * limit, say.
 *
 * Two things are done as `@hono/node-server` does them (2.1.11, read in
 * `examples/golden-app-oidc`), because an app is answered differently if they
 * are not.
 *
 * - The headers are every line of the request as it arrived (`rawHeaders`),
 *   each added under its name. Node's own `headers` has already chosen among
 *   lines of one name: of two `Content-Type` lines it keeps the first, where
 *   the app a project serves is handed both, joined, and reads neither as
 *   JSON. Built from `headers`, this handed over a request no project's
 *   server would.
 * - An address a request line gives whole (`POST http://host/path`) is taken
 *   as it is, and not put after the `Host` header.
 */
export const handing =
  (app: Fetching): RequestListener =>
  (incoming, outgoing) => {
    const sent = incoming.method !== "GET" && incoming.method !== "HEAD";
    const path = incoming.url ?? "/";
    const asked = new Request(
      path.startsWith("http://") || path.startsWith("https://")
        ? path
        : `http://${incoming.headers.host ?? "127.0.0.1"}${path}`,
      {
        ...(incoming.method === undefined ? {} : { method: incoming.method }),
        headers: incoming.rawHeaders.flatMap((name, at, lines): [string, string][] =>
          at % 2 === 0 ? [[name, lines[at + 1] ?? ""]] : [],
        ),
        ...(sent
          ? { body: Readable.toWeb(incoming) as ReadableStream, duplex: "half" as const }
          : {}),
      },
    );

    void Promise.resolve(app.fetch(asked, { incoming })).then(
      async (answer) => {
        outgoing.writeHead(answer.status, [...answer.headers]);
        outgoing.end(Buffer.from(await answer.arrayBuffer()));
      },
      () => {
        outgoing.writeHead(500);
        outgoing.end();
      },
    );
  };

/**
 * Hono, asked over HTTP by Node's own server, for the cases that are about
 * what only a real request has: header lines as they arrived, one name twice
 * among them, and an address at the other end.
 *
 * A created project serves its app with `@hono/node-server`, which hands the
 * app Node's request as `env.incoming`. This does that one thing and nothing
 * else of that package, which this example does not install: the generated
 * routes read `rawHeaders` and the socket's address from there.
 *
 * `ask` is `fetch`. `raw` sends the header lines it is given exactly, a name
 * and then its value, which `fetch` will not do for a name sent twice.
 */
export const hosted = async (
  app: Fetching,
): Promise<
  Readonly<{
    ask: Ask;
    raw: (path: string, method: string, lines: readonly string[], body?: string) => Promise<Raw>;
    /** Where it listens, for a client that takes an address and not a way to ask. */
    origin: string;
  }>
> => {
  const server = createServer(handing(app));

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const { port } = server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${port}`,
    ask: (url, init) => fetch(`http://127.0.0.1:${port}${url}`, init),
    raw: (path, method, lines, body) =>
      new Promise<Raw>((resolve, reject) => {
        const asking = request(
          {
            host: "127.0.0.1",
            port,
            path,
            method,
            // Given as lines, Node adds none of its own: the two a request
            // cannot be read without are said here.
            headers: [
              "host",
              `127.0.0.1:${port}`,
              "content-length",
              String(Buffer.byteLength(body ?? "")),
              ...lines,
            ],
          },
          (answer) => {
            void text(answer).then((read) =>
              resolve({
                status: answer.statusCode ?? 0,
                headers: Object.fromEntries(
                  Object.entries(answer.headers).map(([name, value]) => [name, String(value)]),
                ),
                text: read,
              }),
            );
          },
        );

        asking.once("error", reject);
        asking.end(body);
      }),
  };
};
