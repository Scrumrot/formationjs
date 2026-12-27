import { connect } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { createLogger, defineConfig } from "vite";

// How the web app is served while it is worked on, and built.
//
// The app asks for everything of the service under `/api` (see `API_URL` in
// `src/web/api.ts`), on its own origin. So a browser never makes a request to
// another origin, and the service needs no rule about which origins may call
// it. Something has to take `/api` off and pass the request on. Here, while
// developing, it is this server. Deployed, it is whatever serves the built
// files: one rule in a web server or an ingress.
//
// `/api` and not the service's own paths, because the app has a page at
// `/tasks` and the service has a list at `/tasks`, and a browser asking for
// one must not be answered with the other.
//
// A request is passed on as the browser sent it, `Host` included:
// `changeOrigin` is left unset on purpose. The service takes no write that a
// browser says comes from another site, and where a browser says only where
// its page is (`Origin`), the service holds that to the `Host` the request
// was addressed to. Both are this server's address, as the browser wrote
// them, so a write from the app passes. With `changeOrigin` set, `Host`
// would be the service's own, the two would differ, and a write from a
// browser that sends no `Sec-Fetch-Site` would be refused.

const PORT = Number(process.env["PORT"] ?? 3000);
const SERVICE = `http://localhost:${PORT}`;

// The service is away for a second or two whenever it is started again, which
// is every time its code changes or a migration arrives. The pages are redrawn
// at that same moment and ask at once, and each asks once. So a request that
// finds no service here is held until there is one, and only then passed on:
// passed on at once it is refused, and the page that was open says the server
// is broken until somebody has it load again.
//
// It is held before a byte of it is read and whatever its method is. Nothing
// is sent twice: a request that is held has reached nobody. One the service
// took and then dropped is not asked again, since it may have been carried out.

/**
 * How long a request waits for a service that is not there, in milliseconds.
 * Then it is refused, and that is the answer. Longer than a start takes: with a
 * `DATABASE_URL` the service comes back once somebody has typed `npm run
 * migrate`, and the page is still waiting for it then.
 */
const PATIENCE = 30_000;

/** Whether anything takes connections where the service is. */
const isThere = (): Promise<boolean> =>
  new Promise((resolve) => {
    const trying = connect(PORT, "localhost");

    trying.once("connect", () => {
      trying.destroy();
      resolve(true);
    });
    trying.once("error", () => resolve(false));
  });

/**
 * How long a request is held before this server says why, in milliseconds. A
 * start is over by then. What is still away was never started, or has stopped
 * on an error, or waits for `npm run migrate`, and a page that only waits says
 * none of that.
 */
const SILENCE = 3_000;

const logger = createLogger("warn", { allowClearScreen: false });

/** Said once for each run of this server, however many requests are held and however often. */
const sayAway = (): void =>
  logger.warnOnce(
    `Nothing answers at ${SERVICE}. What a page asks is held until the service is there, for up to ${PATIENCE / 1000} seconds each time. What the service last printed says why it is away.`,
  );

/** Resolves when the service is there, or at `until` whether it is or not. */
const waitedFor = async (until: number): Promise<void> => {
  if ((await isThere()) || Date.now() >= until) return;
  if (until - Date.now() <= PATIENCE - SILENCE) sayAway();
  await pause(50);
  return waitedFor(until);
};

// Who is looking, while developing.
//
// Deployed, a proxy in front of the app checks the browser's certificate and
// says whose it was and who issued it, in headers the service reads (its
// `auth` module). On your own machine there is no such proxy and no
// certificate, so this server stands where the proxy would: it writes the
// same headers, on every request it passes to the service, with whoever
// `DEV_CLIENT_SUBJECT` says you are and whichever authority
// `DEV_CLIENT_ISSUER` says vouched for you. `npm run dev` sets them
// (`scripts/dev.mjs`). With the subject unset nothing is written, and the
// service takes you for nobody, which is the way to see what somebody with
// no certificate is shown.
//
// This is the development server's alone. What serves the built app writes
// no such header, and is told nothing of who you are: there, who is calling
// is what the proxy says and nothing else.
const SUBJECT_HEADER = process.env["CLIENT_CERT_SUBJECT_HEADER"] ?? "";
const VERIFIED_HEADER = process.env["CLIENT_CERT_VERIFIED_HEADER"] ?? "";
const ISSUER_HEADER = process.env["CLIENT_CERT_ISSUER_HEADER"] ?? "";
const SUBJECT = process.env["DEV_CLIENT_SUBJECT"] ?? "";
const ISSUER = process.env["DEV_CLIENT_ISSUER"] ?? "";

/** What the proxy would have written, where there is somebody to say it of. */
const asTheProxy: Readonly<Record<string, string>> =
  SUBJECT_HEADER === "" || SUBJECT === ""
    ? {}
    : {
        [SUBJECT_HEADER]: SUBJECT,
        // Where the service also asks for the proxy's verdict, in the same
        // word it is told to look for.
        ...(VERIFIED_HEADER === ""
          ? {}
          : { [VERIFIED_HEADER]: process.env["CLIENT_CERT_VERIFIED_VALUE"] || "SUCCESS" }),
        // And who issued the certificate, where the service is told whose
        // certificates count. Written even when `DEV_CLIENT_ISSUER` names
        // none: an issuer the browser sent must not be the one that is read.
        ...(ISSUER_HEADER === "" ? {} : { [ISSUER_HEADER]: ISSUER }),
      };

export default defineConfig({
  // Tailwind reads the classes the app's files use and writes one stylesheet
  // of them, which a built page links to: nothing of it is written into the
  // page, so the policy the page is sent with needs no leave for it.
  plugins: [react(), tailwindcss()],
  // `@/components/ui/button` is `src/components/ui/button.tsx`: how the
  // kit's components are imported. `tsconfig.json` says the same to the
  // compiler, and `vitest.config.ts` to the tests.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    // A folder of its own inside dist and not dist itself, so that emptying
    // it takes nothing else a build leaves there.
    outDir: "dist/web",
    emptyOutDir: true,
  },
  server: {
    // No leave for a page of another origin. The app asks under its own
    // (`/api`) and needs none. Left as Vite has it, a page on any other port
    // of this machine is told it may read what the service answers, as
    // whoever is developing, and send it any kind of body.
    cors: false,
    proxy: {
      "/api": {
        target: SERVICE,
        rewrite: (path) => path.replace(/^\/api/, ""),
        // Asked before each request is passed on: see `PATIENCE`. One whose
        // browser has given up meanwhile goes no further, a write least of all.
        bypass: async (request) => {
          await waitedFor(Date.now() + PATIENCE);
          return request.socket.destroyed ? false : undefined;
        },
        // Written over whatever the browser sent under the same names, as a
        // proxy that can be believed does.
        headers: asTheProxy,
        // An answer the service stopped in the middle of is cut off here too. Vite
        // does not do it: its proxy reports the broken connection, or nothing where
        // the service closed it, and leaves the browser waiting for the rest. A
        // list that is followed is an answer with no end, so every restart of the
        // service would leave the page waiting on a list that says nothing more.
        configure: (proxy) => {
          proxy.on("proxyRes", (answer, _request, response) => {
            answer.on("close", () => {
              if (!answer.complete) response.destroy();
            });
          });
        },
      },
    },
  },
});
