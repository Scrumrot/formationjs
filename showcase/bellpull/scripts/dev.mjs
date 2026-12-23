import { spawn, spawnSync } from "node:child_process";

// `npm run dev`: the service and the web app, side by side, in one terminal,
// and somewhere to sign in.
//
// The service asks who is calling, so both halves have to be told of an
// identity provider. If the terminal this is run from names one
// (`OIDC_ISSUER`), that is the one: the service reads `OIDC_ISSUER`,
// `OIDC_AUDIENCE` and `OIDC_JWKS_URL`, and the app reads `VITE_OIDC_ISSUER`
// and `VITE_OIDC_CLIENT_ID`, all of which are then yours to set.
//
// If it names none, a provider to develop against is started with the rest
// (`dev/identity.ts`) and both halves are pointed at it. It asks for no
// password and believes whatever it is told, which is what makes it useful
// here and unfit for anything else. It listens on this machine only.
//
// Each of the three is a script of its own (`dev:identity`, `dev:api`,
// `dev:web`). The provider and the app can be run alone. So can the service,
// in a terminal that sets the three settings it reads: without them it does
// not start, and says which it missed. This only starts them and stops them:
// when one ends, the rest are no use by themselves, so they are stopped and
// this ends with the same code.
//
// Through a shell, because `npm` is a script and not a program on Windows.
// Ctrl-C reaches all of them without help: a terminal sends it to everything
// that was started from it.

const standIn = (process.env.OIDC_ISSUER ?? "") === "";
const port = process.env.IDENTITY_PORT ?? "9090";
// The provider's own name for itself: its tokens say so, and both halves are
// told the same.
const issuer = `http://localhost:${port}`;
const audience = process.env.OIDC_AUDIENCE || "api";

const env = standIn
  ? {
      ...process.env,
      IDENTITY_PORT: port,
      OIDC_ISSUER: issuer,
      OIDC_AUDIENCE: audience,
      OIDC_JWKS_URL: `${issuer}/jwks`,
      VITE_OIDC_ISSUER: issuer,
      VITE_OIDC_CLIENT_ID: process.env.VITE_OIDC_CLIENT_ID || "web",
    }
  : process.env;

const running = [...(standIn ? ["dev:identity"] : []), "dev:api", "dev:web"].map((script) =>
  spawn("npm", ["run", script], { stdio: "inherit", shell: true, env }),
);

// Stopping a script is stopping everything it started. What is started here
// is a shell, which starts npm, which starts a shell of its own for the
// script, and what the script runs is under that: the server is the last of
// four or five. A process that is ended takes nothing it started with it. So
// ending the first of them leaves the server running, on its port, and on
// Windows holding its own program's file, where that is one a build has to
// write again.
//
// Windows has a command that ends a process and everything under it, and
// there a script is stopped with that. Elsewhere there is none: the first
// shell is signalled, and what is under it may go on running, to be ended by
// hand, by its name. That is when one script has ended by itself, and at no
// other time: Ctrl-C reaches every one of them, on any system.
const stopped = (child) =>
  process.platform === "win32"
    ? spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" })
    : child.kill();

// Only what is still running: the number of one that has ended may be
// another program's by now.
const stop = () =>
  running.filter((child) => child.exitCode === null && child.signalCode === null).forEach(stopped);

running.forEach((child) =>
  child.on("exit", (code) => {
    stop();
    process.exit(code ?? 0);
  }),
);

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
