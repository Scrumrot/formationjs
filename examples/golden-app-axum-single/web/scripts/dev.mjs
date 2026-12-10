import { spawn, spawnSync } from "node:child_process";

// `npm run dev`: the service and the web app, side by side, in one terminal.
//
// Each is a script of its own (`dev:api`, `dev:web`) and can be run alone.
// This only starts both and stops both: when either ends, the other is no use
// by itself, so it is stopped and this ends with the same code.
//
// Through a shell, because `npm` is a script and not a program on Windows.
// Ctrl-C reaches both without help: a terminal sends it to everything that was
// started from it.

const running = ["dev:api", "dev:web"].map((script) =>
  spawn("npm", ["run", script], { stdio: "inherit", shell: true }),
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
