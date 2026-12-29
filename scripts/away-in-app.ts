import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as serving } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer as listening } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { createServer } from "vite";
import { expect, it, onTestFinished, vi } from "vitest";

// What a page that is open sees while the service is away, which it is for a
// moment every time a schema changes: `formation sync` writes code and a
// migration, `npm run dev` starts the service again, and the page has already
// asked. And what the service does with a migration it finds then.
//
// `scripts/golden-app.mjs` puts this beside the app's own tests
// (`test/away.test.ts`), and plants the faults it is there to notice. Not one of
// the template's own tests, for the reason `scripts/broken-answer-in-app.ts` gives.

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * A port nothing listens on, from below those a system hands out to whoever asks for
 * any (32768 and up on Linux, 49152 on Windows and macOS). One that is asked for like
 * that and let go is soon given to a test beside these, which open them by the
 * hundred. Then something answers where a service has to stay away: the page's
 * requests go there, and nobody is told that the service is missing.
 */
const freePort = async (): Promise<number> => {
  const port = 20_000 + Math.floor(Math.random() * 10_000);
  const server = listening();
  const taken = await new Promise<boolean>((resolve) => {
    server.once("error", () => resolve(true));
    server.listen(port, "127.0.0.1", () => resolve(false));
  });

  if (taken) return freePort();

  await new Promise((resolve) => server.close(resolve));

  return port;
};

/** Vite as the app sets it up, in front of a service at a port. */
const inFrontOf = async (service: number): Promise<string> => {
  const port = process.env["PORT"];

  // Read when `vite.config.ts` is loaded, and not after.
  process.env["PORT"] = String(service);

  // A cache of its own. The test beside this one starts the same Vite at the same
  // moment, and two that write one folder of prepared packages fail each other.
  const cacheDir = await mkdtemp(join(tmpdir(), "away-vite-"));

  onTestFinished(() => rm(cacheDir, { recursive: true, force: true, maxRetries: 5 }));

  const vite = await createServer({
    configFile: join(ROOT, "vite.config.ts"),
    root: ROOT,
    cacheDir,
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

it("is asked once it is there, once and with the whole of what was sent, where it was away when the page asked", async () => {
  const port = await freePort();
  const at = await inFrontOf(port);
  const heard = vi.fn<(said: string) => void>();
  const asked = [
    fetch(`${at}/api/tasks?limit=20`),
    fetch(`${at}/api/tasks`, { method: "POST", body: JSON.stringify({ title: "Held" }) }),
  ];

  // Longer than any of them takes to be refused by a port with nobody at it.
  await pause(1_000);

  const service = serving((request, response) => {
    void text(request).then((body) => {
      heard(`${request.method} ${request.url} ${body}`);
      response.writeHead(200).end("here");
    });
  });

  // Where `npm run dev` has the service listen (dev.env). On `::1` alone a loop that is
  // busy for a quarter of a second, as Vite's is while it starts, gives that address
  // up before it has read that it was connected (Node's own trying of both).
  await new Promise<void>((resolve) => service.listen(port, "127.0.0.1", resolve));
  onTestFinished(() => {
    service.closeAllConnections();
    service.close();
  });

  const answers = await Promise.all(asked);

  expect(answers.map(({ status }) => status)).toEqual([200, 200]);
  expect([...heard.mock.calls.map(([said]) => said)].sort()).toEqual([
    "GET /tasks?limit=20 ",
    'POST /tasks {"title":"Held"}',
  ]);
}, 20_000);

it("says why once, however many requests it holds, where the service stays away", async () => {
  const port = await freePort();
  const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);

  onTestFinished(() => warned.mockRestore());

  const at = await inFrontOf(port);
  const asked = [fetch(`${at}/api/tasks`), fetch(`${at}/api/tasks?limit=20`)];
  // Of this service, and not whatever else something had to warn of meanwhile.
  const said = () =>
    warned.mock.calls.map(([line]) => String(line)).filter((line) => line.includes(`:${port}`));

  // A page that waits shows nothing. Whoever started only half of the app, or
  // whose service stopped on an error, is told here and nowhere else.
  await vi.waitFor(() => expect(said()).toHaveLength(1), 15_000);
  expect(said()[0]).toContain("held until the service is there");

  const service = serving((_request, response) => response.writeHead(200).end("here"));

  await new Promise<void>((resolve) => service.listen(port, "127.0.0.1", resolve));
  onTestFinished(() => {
    service.closeAllConnections();
    service.close();
  });

  expect((await Promise.all(asked)).map(({ status }) => status)).toEqual([200, 200]);
  // Both waited past the moment it is said at.
  expect(said()).toHaveLength(1);
}, 30_000);

/**
 * What a service that identifies its callers will not start without. Nobody
 * calls it here but for `/livez`, which asks nothing of who that is, so these
 * only have to be there. A service that identifies nobody does not read them.
 */
const CALLERS = {
  CLIENT_CERT_SUBJECT_HEADER: "x-client-cert-subject",
  OIDC_ISSUER: "http://localhost:1",
  OIDC_AUDIENCE: "api",
  OIDC_JWKS_URL: "http://localhost:1/jwks",
};

/** One of the project's own programs, run in `folder`, with all it has said so far. */
const running = (folder: string, port: number, file: string, ...args: readonly string[]) => {
  const said = vi.fn<(piece: string) => void>();
  const child = spawn(
    process.execPath,
    ["--import", import.meta.resolve("tsx"), join(ROOT, "src", file), ...args],
    {
      cwd: folder,
      env: { ...process.env, ...CALLERS, PORT: String(port), DATA_DIR: join(folder, "data") },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const ended = new Promise<number | null>((resolve) => child.once("exit", resolve));

  [child.stdout, child.stderr].forEach((stream) =>
    stream.setEncoding("utf8").on("data", (piece: string) => said(piece)),
  );

  return {
    said: () => said.mock.calls.map(([piece]) => piece).join(""),
    ended,
    stop: async () => {
      child.kill();
      await ended;
    },
  };
};

const DEVELOPING = ["--migrate-embedded", "--wait-for-migrations"];

it("waits for a person before it applies a migration that deletes data, and is there again once they have run it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "away-"));
  const port = await freePort();
  const answers = () =>
    fetch(`http://localhost:${port}/livez`).then(
      () => true,
      () => false,
    );

  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
  await cp(join(ROOT, "migrations"), join(folder, "migrations"), { recursive: true });
  await writeFile(
    join(folder, "migrations", "9000_kept.sql"),
    "create table kept (precious text);\ninsert into kept values ('precious');\n",
  );

  // By a run that ends by itself and closes the database. A server is stopped here
  // by being killed, on Windows, and a database left like that is another matter.
  const first = running(folder, port, "migrate.ts");

  expect(await first.ended, first.said()).toBe(0);
  await writeFile(
    join(folder, "migrations", "9001_renamed.sql"),
    '-- DESTROYS DATA:\n--   the column "precious" of "kept"\n\nalter table kept drop column precious;\n',
  );

  const second = running(folder, port, "server.ts", ...DEVELOPING);

  onTestFinished(second.stop);
  await vi.waitFor(() => expect(second.said()).toContain("Waiting for that."), 30_000);
  expect(second.said()).toContain(
    'Not applied: 9001_renamed.sql, which deletes the column "precious" of "kept".',
  );
  expect(second.said()).toContain("npm run migrate");
  // Not there yet, and not gone either.
  await pause(1_000);
  expect(await answers()).toBe(false);

  const migrating = running(folder, port, "migrate.ts");

  expect(await migrating.ended, migrating.said()).toBe(0);
  expect(migrating.said()).toContain("Applied 9001_renamed.sql");
  await vi.waitFor(async () => expect(await answers(), second.said()).toBe(true), 30_000);
}, 120_000);
