import type { ServerResponse } from "node:http";
import { createServer as serving } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";
import { describe, expect, it, onTestFinished } from "vitest";

import { front } from "../src/front";

// Whether an answer the service stopped in the middle of ends for the browser too,
// through each of the two things a full-stack app puts in between: Vite's proxy
// while it is worked on, and `src/front.ts` once it is deployed. A list that is
// followed is an answer with no end of its own, so one that is left open says for
// ever that nothing is new.
//
// `scripts/golden-app.mjs` puts this beside the app's own tests
// (`test/broken-answer.test.ts`), and plants the fault it is there to notice. Not
// one of the template's own tests, which start nothing that builds or serves the
// web app (see `vitest.config.ts`): how it is served while it is worked on is the
// project's to change.

/** A service that says the first of a stream, and then stops the way it is told to. */
const stoppingBy = async (stop: (socket: Socket) => void): Promise<string> => {
  const service = serving((_request, response: ServerResponse) => {
    const { socket } = response;

    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(": open\n\n", () => {
      if (socket !== null) setTimeout(() => stop(socket), 50);
    });
  });

  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    service.closeAllConnections();
    service.close();
  });

  return `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
};

const throughVite = async (service: string): Promise<string> => {
  const port = process.env["PORT"];

  // What `vite.config.ts` finds the service by, read when it is loaded. It says
  // `localhost`, which is this machine by either name.
  process.env["PORT"] = new URL(service).port;

  const vite = await createServer({
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    root: fileURLToPath(new URL("..", import.meta.url)),
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  }).finally(() => {
    if (port === undefined) delete process.env["PORT"];
    else process.env["PORT"] = port;
  });

  onTestFinished(() => vite.close());
  await vite.listen();

  return `http://127.0.0.1:${(vite.httpServer?.address() as AddressInfo).port}`;
};

const throughFront = async (service: string): Promise<string> => {
  const server = serving(
    front({
      app: new Map() as unknown as Parameters<typeof front>[0]["app"],
      api: new URL(service),
      told: {},
      speaksTo: [],
      sendsOn: [],
      patienceMs: 30_000,
      leaving: () => false,
    }),
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });

  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

describe.each([
  { by: "Vite's proxy", through: throughVite },
  { by: "the server of the built app", through: throughFront },
])("an answer the service stopped in the middle of, through $by", ({ through }) => {
  it.each([
    // A process that was killed, and one that closed what it had open as it left.
    { how: "breaks its connection", stop: (socket: Socket) => void socket.resetAndDestroy() },
    { how: "closes its connection", stop: (socket: Socket) => void socket.end() },
  ])(
    "is cut off for whoever asked when it $how",
    async ({ stop }) => {
      const at = await through(await stoppingBy(stop));
      const answer = await fetch(`${at}/api/tasks`, { headers: { connection: "close" } });

      expect(answer.status).toBe(200);
      // Left open, this waits for a rest that never comes, and the test runs out of time.
      await expect(answer.text()).rejects.toThrow();
    },
    10_000,
  );
});
