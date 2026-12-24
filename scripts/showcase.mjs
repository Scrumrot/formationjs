// Runs the showcase app with its agents: `pnpm showcase`, after `pnpm install`
// and `pnpm build`.
//
// In a copy (`showcase/bellpull/.demo`, which git ignores) and not in place, so
// that a run leaves nothing in the tree: its database, and the kinds of
// question added while it runs (`pnpm showcase:kind`, in
// scripts/showcase-kind.mjs). The copy is made afresh each time, so
// each run starts from the first question. It is inside the project because
// that is where Node finds the project's packages from.
//
//   PORT           the service. 3000 unless set.
//   IDENTITY_PORT  the development sign-in. 9090 unless set.
//   PERSON         whom the agents ask. `developer` unless set.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../showcase/bellpull/", import.meta.url));
const demo = join(project, ".demo");
const api = `http://localhost:${process.env.PORT || 3000}`;

/** One file each in dev/agents. */
const AGENTS = ["buyer", "dispatch", "books"];

/** What is not copied: what is installed, built or kept, and the copy itself. */
const LEFT = new Set(["node_modules", "dist", ".data", ".demo"]);

/** How long the service is waited for. A cold start sets up a database first. */
const PATIENCE = 120_000;

const healthy = () =>
  fetch(`${api}/health`).then(
    ({ ok }) => ok,
    () => false,
  );

/** Whether the service answers before `until`, asked twice a second for as long as `going` says. */
const up = async (until, going) =>
  !going() || Date.now() > until
    ? false
    : (await healthy())
      ? true
      : pause(500).then(() => up(until, going));

/** Whether a program that is ended takes what it started with it. Only here it does not. */
const WINDOWS = process.platform === "win32";

// `apart` is for a program that starts others. Outside Windows it then leads a
// group of its own, which can be told to stop as one: see `stopped`.
const run = (args, env = process.env, apart = false) =>
  spawn(process.execPath, args, {
    cwd: demo,
    stdio: "inherit",
    env,
    detached: apart && !WINDOWS,
  });

const running = (child) => child.exitCode === null && child.signalCode === null;

/** A signal sent, where nobody being there to take it is no failure. */
const told = (pid) => {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // Already gone, which is what was wanted.
  }
};

// On Windows a process that is ended takes nothing it started with it, so the
// whole tree under it is ended by name.
const stopped = (child) =>
  WINDOWS
    ? spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" })
    : child.kill();

// `scripts/dev.mjs` starts three programs through `npm run`, and outside Windows
// a signal to it reaches only the first shell of each: npm and what is under it
// went on, holding the ports, and the next run refused to start. So there it
// leads a group (`apart`) and the group is told, a negative id. It is told even
// when `dev.mjs` has ended, because that is how one of its three ending by
// itself looks from here, with the other two still running.
const stoppedWithAllUnderIt = (child) =>
  WINDOWS ? [child].filter(running).forEach(stopped) : told(-child.pid);

if (!existsSync(join(project, "node_modules"))) {
  console.error("The showcase's packages are not installed. Run: pnpm install");
  process.exit(1);
}

// Asked first: a run that is still going has the copy's database open, and an
// agent sent to somebody else's service would write to it.
if (await healthy()) {
  console.error(`Something is already answering at ${api}. Stop it, or set PORT to another.`);
  process.exit(1);
}

rmSync(demo, { recursive: true, force: true });
mkdirSync(demo);
// An entry at a time: Node refuses to copy a folder into itself, whatever is
// left out of the copy.
readdirSync(project)
  .filter((name) => !LEFT.has(name))
  .forEach((name) => cpSync(join(project, name), join(demo, name), { recursive: true }));

// Where this run is, for `pnpm showcase:kind`: it is typed in another terminal,
// which knows nothing of the PORT this one was given.
writeFileSync(join(demo, ".run.json"), JSON.stringify({ api }));

// However this script ends, what it started ends with it: when the app stops by
// itself, when the service never answers, on Ctrl-C, when the terminal is closed,
// and on a signal that comes before the service is up. Each is a way out through
// `process.exit`, and what
// runs on the way out has to be finished when it returns, which `stopped` is.
// A child that is left would go on: an agent waits for the service for ever.
const endedWithThis = (children) =>
  process.on("exit", () => children.filter(running).forEach(stopped));

// Eight hours, so that no sign-in runs out while the app is being shown: when
// one does, the app asks for another and what was being typed is lost.
const dev = run(["scripts/dev.mjs"], { IDENTITY_LIFETIME: "28800", ...process.env }, true);

process.on("exit", () => stoppedWithAllUnderIt(dev));
["SIGINT", "SIGTERM", "SIGHUP"].forEach((signal) => process.on(signal, () => process.exit(0)));
dev.on("exit", (code) => process.exit(code ?? 0));

if (!(await up(Date.now() + PATIENCE, () => running(dev)))) {
  console.error(`The service did not answer at ${api}/health.`);
  process.exit(1);
}

// An agent that has done its work ends, and the app goes on.
endedWithThis(AGENTS.map((name) => run(["--import", "tsx", `dev/agents/${name}.ts`])));
