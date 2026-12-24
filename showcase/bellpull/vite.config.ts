import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// How the web app is served while it is worked on, and built.
//
// The app asks for everything of the service under `/api` (see `API_URL` in
// `src/web/App.tsx`), on its own origin. So a browser never makes a request to
// another origin, and the service needs no rule about which origins may call
// it. Something has to take `/api` off and pass the request on. Here, while
// developing, it is this server. Deployed, it is whatever serves the built
// files: one rule in a web server or an ingress.
//
// `/api` and not the service's own paths, because the app has a page at
// `/tasks` and the service has a list at `/tasks`, and a browser asking for
// one must not be answered with the other.

const SERVICE = `http://localhost:${process.env["PORT"] ?? 3000}`;

export default defineConfig({
  plugins: [react()],
  build: {
    // A folder of its own inside dist and not dist itself, so that emptying
    // it takes nothing else a build leaves there.
    outDir: "dist/web",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": {
        target: SERVICE,
        rewrite: (path) => path.replace(/^\/api/, ""),
        // Formation gap: a list that is followed is an answer with no end, and
        // when the service stops under one, Vite reports it and leaves the
        // browser's half open. The page would wait on it for ever and look well.
        // Closed here, it is a connection that broke, and is made again.
        configure: (proxy) => {
          proxy.on("error", (_cause, _request, response) => {
            if ("headersSent" in response && response.headersSent) response.destroy();
          });
        },
      },
    },
  },
});
